"""Infer the upstream/WAN interface from route topology, addressing and traffic.

The detector is a small logistic-regression model. Prior weights encode common
RouterOS WAN layouts; operator confirmations adjust those weights online so the
model adapts to the networks it is deployed on.
"""

import copy
import math
import re
import threading
import time
from ipaddress import ip_address, ip_interface, ip_network

from sqlalchemy.orm import Session

from ..models import Device, Interface, RouterAddress, utcnow
from ..serializers import route_dict
from ..settings_service import get_setting, set_setting
from . import route_cache
from .collector import connector_for_credentials, credentials_from_device
from .mikrotik.base import MikrotikError

MODEL_VERSION = 1
DETECTION_TTL_SECONDS = 300.0
FEEDBACK_LEARNING_RATE = 0.25

FEATURE_KEYS = (
    "default_route",
    "default_pref_src",
    "gateway_subnet",
    "gateway_interface",
    "public_address",
    "p2p_address",
    "running",
    "wan_name",
    "wan_type",
    "dynamic_address",
    "traffic_share",
    "has_p2p_peer",
)

FEATURE_LABELS = {
    "default_route": "Carries an active default route",
    "default_pref_src": "Default route uses this interface's source address",
    "gateway_subnet": "Default gateway sits on this link",
    "gateway_interface": "Default route exits through this interface",
    "public_address": "Has a public or upstream-facing address",
    "p2p_address": "Has a point-to-point subnet",
    "running": "Link is running",
    "wan_name": "Name looks like a WAN/uplink",
    "wan_type": "Interface type looks like a WAN",
    "dynamic_address": "Address is assigned dynamically",
    "traffic_share": "Carries meaningful traffic",
    "has_p2p_peer": "A point-to-point peer can be derived",
}

DEFAULT_MODEL = {
    "version": MODEL_VERSION,
    "bias": -2.5,
    "weights": {
        "default_route": 2.4,
        "default_pref_src": 1.0,
        "gateway_subnet": 1.8,
        "gateway_interface": 1.5,
        "public_address": 1.4,
        "p2p_address": 1.2,
        "running": 0.5,
        "wan_name": 0.9,
        "wan_type": 0.7,
        "dynamic_address": 0.4,
        "traffic_share": 0.9,
        "has_p2p_peer": 0.8,
    },
    "feedback_count": 0,
}

_CACHE_TTL_SECONDS = DETECTION_TTL_SECONDS
_cache: dict[int, tuple[float, dict]] = {}
_cache_lock = threading.Lock()

_PRIVATE_NETWORKS = tuple(
    ip_network(value)
    for value in (
        "0.0.0.0/8",
        "10.0.0.0/8",
        "127.0.0.0/8",
        "169.254.0.0/16",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "224.0.0.0/4",
        "::1/128",
        "fe80::/10",
        "fc00::/7",
        "ff00::/8",
    )
)
_WAN_NAME = re.compile(
    r"(?:^|[-_.])(wan|uplink|upstream|isp|internet|inet|transit|backhaul|pppoe|lte|wwan|5g)(?:$|[-_.])",
    re.IGNORECASE,
)
_WAN_TYPE = re.compile(r"(pppoe|lte|wwan|5g)", re.IGNORECASE)


def _sigmoid(value: float) -> float:
    if value >= 0:
        return 1 / (1 + math.exp(-value))
    exponent = math.exp(value)
    return exponent / (1 + exponent)


def _load_model(db: Session) -> dict:
    stored = get_setting(db, "upstream_model", {})
    stored = stored if isinstance(stored, dict) else {}
    weights = dict(DEFAULT_MODEL["weights"])
    incoming = stored.get("weights")
    if isinstance(incoming, dict):
        for key in FEATURE_KEYS:
            try:
                weights[key] = float(incoming.get(key, weights[key]))
            except (TypeError, ValueError):
                continue
    try:
        bias = float(stored.get("bias", DEFAULT_MODEL["bias"]))
    except (TypeError, ValueError):
        bias = DEFAULT_MODEL["bias"]
    try:
        feedback_count = int(stored.get("feedback_count", 0))
    except (TypeError, ValueError):
        feedback_count = 0
    return {"version": MODEL_VERSION, "bias": bias, "weights": weights, "feedback_count": feedback_count}


def _parse_gateway(value: str) -> tuple[str, str]:
    text = (value or "").strip()
    gateway_ip = ""
    gateway_iface = ""
    for token in re.split(r"[\s,]+", text):
        token = token.strip("[]()")
        if not token:
            continue
        candidate = token
        if "%" in token:
            candidate, _, gateway_iface = token.partition("%")
        try:
            gateway_ip = str(ip_address(candidate))
            return gateway_ip, gateway_iface
        except ValueError:
            if not gateway_iface:
                gateway_iface = token
    return gateway_ip, gateway_iface


def _interface_addresses(addresses: list[RouterAddress]) -> list:
    parsed = []
    for row in addresses:
        try:
            parsed.append(ip_interface(row.address))
        except ValueError:
            continue
    return parsed


def _ip_on_link(ip: str, links: list) -> bool:
    try:
        address = ip_address(ip)
    except ValueError:
        return False
    for link in links:
        try:
            if address in link.network:
                return True
        except TypeError:
            continue
    return False


def _p2p_details(links: list) -> tuple[bool, str]:
    for link in links:
        prefix = link.network.prefixlen
        is_v4 = link.version == 4
        if (is_v4 and prefix in (30, 31)) or (not is_v4 and prefix in (126, 127)):
            hosts = list(link.network.hosts())
            if link.ip in hosts and len(hosts) == 2:
                peer = hosts[1] if hosts[0] == link.ip else hosts[0]
                return True, str(peer)
    return False, ""


def _upstream_facing(address) -> bool:
    if address.is_unspecified or address.is_loopback or address.is_link_local or address.is_multicast:
        return False
    for network in _PRIVATE_NETWORKS:
        if address.version == network.version and address in network:
            return False
    return True


def _default_routes(routes: list[dict]) -> list[dict]:
    defaults = [
        route
        for route in routes
        if route.get("dst_address") in ("0.0.0.0/0", "::/0")
        and route.get("active")
        and not route.get("disabled")
    ]
    defaults.sort(
        key=lambda route: (
            0 if (route.get("routing_table") or "main") == "main" else 1,
            route.get("distance") if route.get("distance") is not None else 9999,
        )
    )
    return defaults


def _route_matches(
    route: dict,
    name: str,
    links: list,
    pref_sources: set[str],
) -> tuple[bool, bool, str, bool]:
    gateway_ip, gateway_iface = _parse_gateway(route.get("gateway", ""))
    matched = False
    gateway_on_link = False
    gateway_via_iface = False
    if gateway_iface and gateway_iface == name:
        matched = True
        gateway_via_iface = True
    if gateway_ip and _ip_on_link(gateway_ip, links):
        matched = True
        gateway_on_link = True
    pref_src = route.get("pref_src") or ""
    if pref_src and (pref_src in pref_sources or _ip_on_link(pref_src, links)):
        matched = True
    return matched, gateway_on_link, gateway_ip, gateway_via_iface


def _load_routes(db: Session, device: Device) -> tuple[list[dict], str]:
    entry = route_cache.get(device.id)
    if entry is not None:
        return entry.routes, ""
    try:
        with route_cache.lock_for(device.id):
            entry = route_cache.get(device.id)
            if entry is not None:
                return entry.routes, ""
            connector = connector_for_credentials(credentials_from_device(device))
            routes = connector.routing_table()
            entry = route_cache.put(
                device.id,
                [route_dict(route) for route in routes],
                total=len(routes),
                fetched_at=utcnow(),
            )
            return entry.routes, ""
    except MikrotikError as exc:
        return [], exc.message


def _build_candidate(
    iface: Interface,
    addresses: list[RouterAddress],
    defaults: list[dict],
    traffic_max: float,
    model: dict,
) -> dict:
    links = _interface_addresses(addresses)
    address_texts = [row.address for row in addresses]
    pref_sources = {row.address.split("/", 1)[0] for row in addresses}
    has_p2p, peer = _p2p_details(links)
    public_addresses = [row.address for row in addresses if _upstream_facing(_address_ip(row.address))]

    default_match = False
    pref_match = False
    gateway_on_link = False
    gateway_via_iface = False
    gateway_ip = ""
    pref_src = ""
    for route in defaults:
        matched, on_link, gw_ip, via_iface = _route_matches(route, iface.name, links, pref_sources)
        if not matched:
            continue
        default_match = True
        gateway_on_link = gateway_on_link or on_link
        gateway_via_iface = gateway_via_iface or via_iface
        gateway_ip = gw_ip or gateway_ip
        candidate_pref = route.get("pref_src") or ""
        if candidate_pref and (candidate_pref in pref_sources or _ip_on_link(candidate_pref, links)):
            pref_match = True
            pref_src = candidate_pref
        if gateway_on_link or gateway_via_iface:
            break

    traffic = max(float(iface.rx_bps or 0) + float(iface.tx_bps or 0), 0.0)
    traffic_share = 0.0
    if traffic_max > 0 and traffic > 0:
        traffic_share = math.log1p(traffic) / math.log1p(traffic_max)

    features = {
        "default_route": 1.0 if default_match else 0.0,
        "default_pref_src": 1.0 if pref_match else 0.0,
        "gateway_subnet": 1.0 if gateway_on_link else 0.0,
        "gateway_interface": 1.0 if gateway_via_iface else 0.0,
        "public_address": 1.0 if public_addresses else 0.0,
        "p2p_address": 1.0 if has_p2p else 0.0,
        "running": 1.0 if iface.running and not iface.disabled else 0.0,
        "wan_name": 1.0 if _WAN_NAME.search(iface.name or "") else 0.0,
        "wan_type": 1.0 if _WAN_TYPE.search(iface.iface_type or "") else 0.0,
        "dynamic_address": 1.0 if any(row.dynamic for row in addresses) else 0.0,
        "traffic_share": round(traffic_share, 4),
        "has_p2p_peer": 1.0 if has_p2p or bool(gateway_ip) else 0.0,
    }
    score = model["bias"] + sum(features[key] * model["weights"][key] for key in FEATURE_KEYS)
    confidence = _sigmoid(score)

    p2p_target = gateway_ip if gateway_on_link else peer
    reasons: list[str] = []
    if default_match:
        reasons.append("Carries an active default route")
    if gateway_on_link and gateway_ip:
        reasons.append(f"Gateway {gateway_ip} is on this link")
    elif gateway_via_iface:
        reasons.append("Default route exits through this interface")
    if pref_match and pref_src:
        reasons.append(f"Default route uses source {pref_src}")
    if public_addresses:
        reasons.append(f"Upstream-facing address {public_addresses[0]}")
    if has_p2p and peer:
        reasons.append(f"Point-to-point peer {peer}")
    if iface.running and not iface.disabled:
        reasons.append("Link is running")
    if features["wan_name"]:
        reasons.append("Name looks like a WAN/uplink")
    if features["wan_type"]:
        reasons.append("Interface type looks like a WAN")
    if features["dynamic_address"]:
        reasons.append("Address is assigned dynamically")

    return {
        "interface": iface.name,
        "type": iface.iface_type or "",
        "addresses": address_texts,
        "running": bool(iface.running and not iface.disabled),
        "confidence": round(confidence, 3),
        "score": round(score, 3),
        "gateway": gateway_ip,
        "p2p_ip": p2p_target,
        "pref_src": pref_src,
        "reasons": reasons[:5],
        "features": features,
    }


def _address_ip(value: str):
    try:
        return ip_interface(value).ip
    except ValueError:
        return ip_address("0.0.0.0")


def _compute(db: Session, device: Device) -> dict:
    interfaces = (
        db.query(Interface)
        .filter(Interface.device_id == device.id)
        .order_by(Interface.name)
        .all()
    )
    addresses = db.query(RouterAddress).filter(RouterAddress.device_id == device.id).all()
    by_interface: dict[str, list[RouterAddress]] = {}
    for row in addresses:
        by_interface.setdefault(row.interface, []).append(row)

    routes, route_error = _load_routes(db, device)
    defaults = _default_routes(routes)
    traffic_max = max(
        (float(iface.rx_bps or 0) + float(iface.tx_bps or 0) for iface in interfaces),
        default=0.0,
    )
    model = _load_model(db)
    candidates = [
        _build_candidate(iface, by_interface.get(iface.name, []), defaults, traffic_max, model)
        for iface in interfaces
    ]
    candidates.sort(key=lambda item: (item["confidence"], item["score"]), reverse=True)
    primary = candidates[0] if candidates and candidates[0]["confidence"] >= 0.5 else None
    return {
        "detected_at": utcnow().isoformat() + "Z",
        "primary": primary,
        "candidates": candidates[:10],
        "model": {
            "version": model["version"],
            "feedback_count": model["feedback_count"],
            "features": list(FEATURE_KEYS),
            "feature_labels": FEATURE_LABELS,
        },
        "route_error": route_error,
    }


def detect(db: Session, device: Device, refresh: bool = False) -> dict:
    now = time.monotonic()
    with _cache_lock:
        cached = _cache.get(device.id)
    if not refresh and cached is not None and cached[0] > now:
        return copy.deepcopy(cached[1])
    result = _compute(db, device)
    ttl = 60.0 if result.get("route_error") else _CACHE_TTL_SECONDS
    with _cache_lock:
        _cache[device.id] = (now + ttl, result)
    return copy.deepcopy(result)


def invalidate(device_id: int) -> None:
    with _cache_lock:
        _cache.pop(device_id, None)


def apply_feedback(db: Session, device: Device, interface_name: str, is_upstream: bool) -> dict:
    detection = detect(db, device, refresh=True)
    candidate = next(
        (item for item in detection["candidates"] if item["interface"] == interface_name),
        None,
    )
    if candidate is None:
        raise ValueError("Interface is not a candidate for upstream detection")

    model = _load_model(db)
    probability = float(candidate["confidence"])
    label = 1.0 if is_upstream else 0.0
    gradient = (label - probability) * FEEDBACK_LEARNING_RATE
    for key in FEATURE_KEYS:
        model["weights"][key] = round(model["weights"][key] + gradient * candidate["features"][key], 5)
    model["bias"] = round(model["bias"] + gradient, 5)
    model["feedback_count"] += 1
    model["version"] = MODEL_VERSION
    set_setting(db, "upstream_model", model)
    invalidate(device.id)
    return detect(db, device, refresh=True)
