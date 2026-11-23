import threading
import time
from collections import Counter, defaultdict
from datetime import timedelta
from ipaddress import ip_address, ip_network

from sqlalchemy.orm import Session

from ..models import AppTrafficSample, Device, Interface, RouterAddress, utcnow
from . import asn_lookup, upstream_monitor
from .collector import credentials_from_device
from .mikrotik.base import MikrotikError, TorchFlow, parse_torch_rows
from .mikrotik.factory import connector_for

APP_CATEGORIES = ("facebook", "youtube", "tiktok", "telegram", "vpn", "cdn", "other")
APP_CATEGORY_LABELS = {
    "facebook": "Facebook",
    "youtube": "YouTube / Google",
    "tiktok": "TikTok",
    "telegram": "Telegram",
    "vpn": "VPN",
    "cdn": "CDN",
    "other": "Other",
}
APP_TRAFFIC_INTERVAL = timedelta(minutes=5)
APP_TRAFFIC_DURATION_SECONDS = 5
APP_TRAFFIC_RETENTION_DAYS = 7

# Domain classification uses the router's DNS cache, which catches CDN hostnames
# (googlevideo, tiktokcdn, fbcdn) that no static IP list covers reliably.
DOMAIN_HINTS = (
    (
        "facebook",
        (
            "facebook.com",
            "fbcdn.net",
            "fb.com",
            "fb.gg",
            "instagram.com",
            "cdninstagram.com",
            "whatsapp.com",
            "whatsapp.net",
            "messenger.com",
            "meta.com",
        ),
    ),
    (
        "youtube",
        (
            "googlevideo.com",
            "youtube.com",
            "youtu.be",
            "ytimg.com",
            "ggpht.com",
            "youtube-nocookie.com",
        ),
    ),
    (
        "tiktok",
        (
            "tiktok.com",
            "v16-webapp-prime.tiktok.com",
            "tiktokcdn.com",
            "tiktokcdn-us.com",
            "tiktokv.com",
            "byteoversea.com",
            "ibytedtos.com",
            "bytedance.com",
            "byteimg.com",
            "musical.ly",
        ),
    ),
    (
        "telegram",
        (
            "telegram.org",
            "telegram.me",
            "t.me",
            "telegra.ph",
        ),
    ),
    (
        "cdn",
        (
            "akamai.net",
            "akamaized.net",
            "akamaihd.net",
            "akamaiedge.net",
            "edgesuite.net",
            "edgekey.net",
            "cloudfront.net",
            "cloudflare.com",
            "fastly.net",
            "cdn77.org",
            "cdn77.com",
            "b-cdn.net",
            "edgecastcdn.net",
            "llnwd.net",
            "nflxvideo.net",
            "nflximg.net",
            "netflix.com",
            "jsdelivr.net",
        ),
    ),
)

# Coarse snapshots of well-known announced ranges; a subset, IPv4 only.
PREFIX_HINTS = {
    "facebook": tuple(
        ip_network(prefix)
        for prefix in (
            "31.13.24.0/21",
            "31.13.64.0/18",
            "45.64.40.0/22",
            "57.141.0.0/16",
            "66.220.144.0/20",
            "69.63.176.0/20",
            "69.171.224.0/19",
            "74.119.76.0/22",
            "102.132.96.0/20",
            "103.4.96.0/22",
            "129.134.0.0/16",
            "157.240.0.0/16",
            "163.70.128.0/17",
            "173.252.64.0/18",
            "179.60.192.0/22",
            "185.60.216.0/22",
            "204.15.20.0/22",
        )
    ),
    "youtube": tuple(
        ip_network(prefix)
        for prefix in (
            "64.233.160.0/19",
            "72.14.192.0/18",
            "74.125.0.0/16",
            "108.177.0.0/16",
            "142.250.0.0/15",
            "142.251.0.0/16",
            "172.217.0.0/16",
            "172.253.0.0/16",
            "173.194.0.0/16",
            "192.178.0.0/15",
            "209.85.128.0/17",
            "216.58.192.0/19",
            "216.239.32.0/19",
        )
    ),
    "telegram": tuple(
        ip_network(prefix)
        for prefix in (
            "91.108.4.0/22",
            "91.108.8.0/22",
            "91.108.12.0/22",
            "91.108.16.0/22",
            "91.108.20.0/22",
            "91.108.56.0/22",
            "91.105.192.0/23",
            "95.161.64.0/20",
            "149.154.160.0/20",
            "185.76.151.0/24",
        )
    ),
    # Cloudflare and Fastly publish their edge ranges; Akamai is too fragmented
    # to list reliably and is covered by its ASNs instead.
    "cdn": tuple(
        ip_network(prefix)
        for prefix in (
            "173.245.48.0/20",
            "103.21.244.0/22",
            "103.22.200.0/22",
            "103.31.4.0/22",
            "141.101.64.0/18",
            "108.162.192.0/18",
            "190.93.240.0/20",
            "188.114.96.0/20",
            "197.234.240.0/22",
            "198.41.128.0/17",
            "162.158.0.0/15",
            "104.16.0.0/13",
            "104.24.0.0/14",
            "172.64.0.0/13",
            "131.0.72.0/22",
            "151.101.0.0/16",
            "199.232.0.0/16",
            "23.235.32.0/20",
            "43.249.72.0/22",
        )
    ),
}

# ASN fallback: catches Meta/ByteDance and VPN-provider addresses outside the
# static ranges. Looked up lazily via Team Cymru and cached for 24 hours.
ASN_CATEGORIES = {
    "AS32934": "facebook",  # Meta
    "AS396986": "tiktok",  # ByteDance
    "AS138699": "tiktok",  # TikTok Pte. Ltd.
    "AS15169": "youtube",  # Google (label covers YouTube and other Google apps)
    "AS62014": "telegram",
    "AS62041": "telegram",
    "AS59930": "telegram",
    "AS44907": "telegram",
    "AS211157": "telegram",
    "AS209103": "vpn",  # ProtonVPN
    "AS9009": "vpn",  # M247 Europe (VPN/hosting)
    "AS20940": "cdn",  # Akamai
    "AS16625": "cdn",  # Akamai
    "AS21342": "cdn",  # Akamai
    "AS13335": "cdn",  # Cloudflare
    "AS54113": "cdn",  # Fastly
    "AS2906": "cdn",  # Netflix Open Connect
    "AS212238": "cdn",  # Datacamp / CDN77
    "AS60068": "cdn",  # CDN77
}
ASN_LOOKUP_HOSTS = 50

VPN_PORTS = {
    "udp": (500, 1701, 4500, 1194, 51820),
    "tcp": (1723, 1194),
}
VPN_PROTOCOLS = ("gre", "esp", "ah", "ipsec-esp", "ipsec-ah", "l2tp", "l2tp-ipsec")

_PRIVATE_NETWORKS = tuple(
    ip_network(prefix)
    for prefix in (
        "0.0.0.0/8",
        "10.0.0.0/8",
        "100.64.0.0/10",
        "127.0.0.0/8",
        "169.254.0.0/16",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "224.0.0.0/4",
    )
)


def _public_interface(db: Session, device_id: int) -> str:
    counts: Counter[str] = Counter()
    rows = (
        db.query(RouterAddress)
        .filter(RouterAddress.device_id == device_id, RouterAddress.disabled.is_(False))
        .all()
    )
    for row in rows:
        interface = (row.interface or "").strip()
        lowered = interface.lower()
        if not interface or lowered.startswith("lo") or "loopback" in lowered:
            continue
        host = (row.address or "").split("/", 1)[0]
        try:
            address = ip_address(host)
        except ValueError:
            continue
        if address.version != 4 or any(address in network for network in _PRIVATE_NETWORKS):
            continue
        counts[interface] += 1
    return counts.most_common(1)[0][0] if counts else ""


def _default_route_interface(connector) -> str:
    try:
        routes = connector.routing_table()
    except MikrotikError:
        return ""
    default = next(
        (route for route in routes if route.dst_address == "0.0.0.0/0" and route.active and not route.disabled),
        None,
    )
    if default is None:
        return ""
    gateway = (default.gateway or "").split(",", 1)[0].strip()
    try:
        gateway_ip = ip_address(gateway)
    except ValueError:
        return gateway
    for route in routes:
        if not route.connect or route.disabled or not route.active:
            continue
        try:
            network = ip_network(route.dst_address, strict=False)
        except ValueError:
            continue
        if gateway_ip in network:
            return route.gateway
    return ""


def dns_domains(rows) -> dict[str, tuple[str, ...]]:
    mapping: dict[str, list[str]] = defaultdict(list)
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        row_type = str(row.get("type", "") or "").upper()
        if row_type not in ("", "A", "AAAA"):
            continue
        # RouterOS 7 reports the resolved value in "data"; older exports used "address".
        address = str(row.get("data") or row.get("address") or "").strip()
        name = str(row.get("name", "") or "").strip().lower().rstrip(".")
        if not address or not name:
            continue
        try:
            ip_address(address)
        except ValueError:
            continue
        mapping[address].append(name)
    return {address: tuple(names) for address, names in mapping.items()}


def _local_hosts(db: Session, device_id: int) -> set[str]:
    rows = db.query(RouterAddress.address).filter(RouterAddress.device_id == device_id).all()
    return {
        host
        for (value,) in rows
        if (host := str(value or "").split("/", 1)[0].strip())
    }


def _is_remote_host(host: str, local_hosts: set[str]) -> bool:
    if not host or host in local_hosts:
        return False
    try:
        address = ip_address(host)
    except ValueError:
        return True
    return not any(address in network for network in _PRIVATE_NETWORKS)


def remote_endpoint(flow: TorchFlow, local_hosts: set[str]) -> tuple[str, int | None]:
    """Torch rows carry the remote side in either src or dst depending on direction."""
    src_remote = _is_remote_host(flow.src_host, local_hosts)
    dst_remote = _is_remote_host(flow.dst_host, local_hosts)
    if src_remote and not dst_remote:
        return flow.src_host, flow.src_port
    if dst_remote and not src_remote:
        return flow.dst_host, flow.dst_port
    if not src_remote and not dst_remote:
        return flow.dst_host, flow.dst_port

    def service_port(port: int | None) -> bool:
        return port is not None and (port <= 1024 or port in (1194, 1701, 1723, 4500, 51820, 51821))

    src_service = service_port(flow.src_port)
    dst_service = service_port(flow.dst_port)
    if src_service != dst_service:
        return (flow.src_host, flow.src_port) if src_service else (flow.dst_host, flow.dst_port)
    # Both sides look public (for example the router's own WAN address is not
    # tracked in RouterAddress); the server side is usually the source of replies.
    return flow.src_host, flow.src_port


def _matches_domain(name: str, hint: str) -> bool:
    return name == hint or name.endswith("." + hint)


def category_for(host: str, protocol: str, port: int | None, domains: dict[str, tuple[str, ...]]) -> str:
    if host:
        for name in domains.get(host, ()):
            for category, hints in DOMAIN_HINTS:
                if any(_matches_domain(name, hint) for hint in hints):
                    return category
    if protocol in VPN_PROTOCOLS or (port is not None and port in VPN_PORTS.get(protocol, ())):
        return "vpn"
    if host:
        try:
            address = ip_address(host)
        except ValueError:
            return "other"
        for category, networks in PREFIX_HINTS.items():
            if any(address in network for network in networks):
                return category
    return "other"


def upstream_interface(db: Session, device: Device, connector=None) -> str:
    config = upstream_monitor.config_values(upstream_monitor.get_config(db, device.id))
    configured = str(config.get("upstream_interface") or "").strip()
    if configured:
        return configured
    if connector is not None:
        routed = _default_route_interface(connector)
        if routed:
            exists = (
                db.query(Interface.id)
                .filter(Interface.device_id == device.id, Interface.name == routed, Interface.disabled.is_(False))
                .first()
            )
            if exists is not None:
                return routed
    public = _public_interface(db, device.id)
    if public:
        return public
    rows = (
        db.query(Interface)
        .filter(
            Interface.device_id == device.id,
            Interface.running.is_(True),
            Interface.disabled.is_(False),
        )
        .all()
    )

    def rank(row: Interface) -> tuple[int, str]:
        name = row.name.lower()
        if "wan" in name or "uplink" in name:
            return (0, name)
        if "sfp" in name:
            return (1, name)
        if name.startswith("ether"):
            return (2, name)
        if "pppoe" in name:
            return (3, name)
        return (5, name)

    rows.sort(key=rank)
    return rows[0].name if rows else ""


def _collect_flows(connector, interface: str) -> tuple[list[TorchFlow], MikrotikError | None]:
    """Torch in a few tries, shortening the window when a device struggles.

    Busy or slow routers reject a second torch while one is winding down (404/400)
    and a 5-second capture over a lossy management link often fails, so later
    attempts capture a shorter window instead of repeating the same request.
    """
    last_error: MikrotikError | None = None
    durations = (APP_TRAFFIC_DURATION_SECONDS, 3, 2, 2)
    for attempt, duration in enumerate(durations):
        try:
            rows = connector.torch(interface, duration)
        except MikrotikError as exc:
            last_error = exc
            retryable = any(
                marker in exc.message
                for marker in ("404", "400", "timed out", "Cannot connect")
            )
            if attempt == len(durations) - 1 or not retryable:
                break
            # 404/400 means torch could not start because another capture is still
            # winding down on the router; give it longer than a plain link retry.
            busy = "404" in exc.message or "400" in exc.message
            time.sleep(10 if busy else 6)
            continue
        if rows and not any(
            row.get("src-address") or row.get("dst-address") for row in rows if isinstance(row, dict)
        ):
            # Aggregate-only output (older RouterOS); more attempts add no detail.
            return [], None
        flows = [flow for flow in parse_torch_rows(rows) if flow.src_host or flow.dst_host]
        if flows and any((flow.rx_bps + flow.tx_bps) > 0 for flow in flows):
            return flows, None
        last_error = None
        if attempt < len(durations) - 1:
            time.sleep(4)
    return [], last_error


# RouterOS runs one torch at a time; serialize captures so a slow device does not
# collide with a retry or another device's sample.
_torch_lock = threading.Lock()


def sample_device(db: Session, device: Device) -> dict:
    connector = connector_for(credentials_from_device(device))
    interface = upstream_interface(db, device, connector)
    if not interface:
        return {"ok": False, "skipped": "no_interface"}
    try:
        dns_rows = connector.dns_cache()
    except MikrotikError:
        dns_rows = []

    with _torch_lock:
        flows, torch_error = _collect_flows(connector, interface)
    if torch_error is not None:
        if "404" in torch_error.message:
            return {"ok": False, "skipped": "torch_404", "interface": interface}
        return {"ok": False, "error": torch_error.message, "interface": interface}
    if not flows:
        return {"ok": False, "skipped": "no_flow_detail", "interface": interface}

    domains = dns_domains(dns_rows)
    local_hosts = _local_hosts(db, device.id)
    evaluated: list[tuple[TorchFlow, str, int | None, str]] = []
    other_rates: dict[str, float] = defaultdict(float)
    for flow in flows:
        host, port = remote_endpoint(flow, local_hosts)
        category = category_for(host, flow.protocol, port, domains)
        evaluated.append((flow, host, port, category))
        if category == "other" and host:
            other_rates[host] += flow.rx_bps + flow.tx_bps

    asn_map: dict[str, str] = {}
    if other_rates:
        top_hosts = [
            host
            for host, _ in sorted(other_rates.items(), key=lambda item: -item[1])[:ASN_LOOKUP_HOSTS]
        ]
        for host, info in asn_lookup.lookup_asns(top_hosts).items():
            assigned = ASN_CATEGORIES.get((info or {}).get("asn", ""))
            if assigned:
                asn_map[host] = assigned

    totals: dict[str, list[float]] = {category: [0.0, 0.0] for category in APP_CATEGORIES}
    for flow, host, _port, category in evaluated:
        if category == "other":
            category = asn_map.get(host, "other")
        totals[category][0] += flow.rx_bps
        totals[category][1] += flow.tx_bps

    total_bps = round(sum(rx + tx for rx, tx in totals.values()), 1)
    if total_bps <= 0:
        # A busy router never reports zero; treat it as an empty torch read, not real traffic.
        return {"ok": False, "skipped": "no_traffic", "interface": interface}

    ts = utcnow()
    for category in APP_CATEGORIES:
        db.add(
            AppTrafficSample(
                device_id=device.id,
                ts=ts,
                interface_name=interface,
                category=category,
                rx_bps=round(totals[category][0], 1),
                tx_bps=round(totals[category][1], 1),
            )
        )
    db.commit()
    return {"ok": True, "interface": interface, "rows": len(flows), "total_bps": total_bps}
