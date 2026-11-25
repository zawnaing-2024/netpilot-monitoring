"""Read-only neighbour discovery and per-site topology assembly."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import func
from sqlalchemy.orm import Session

from ..models import Alert, Device, Interface, RouterAddress, Site, TopologyLink, utcnow
from ..serializers import iso, site_dict
from .collector import connector_for_credentials, credentials_from_device
from .mikrotik.base import MikrotikError, NeighborSnapshot, normalize_mac

MAX_DISCOVERY_WORKERS = 6
AUTO_DISCOVERY_MINUTES = 20


@dataclass
class _Scan:
    device_id: int
    name: str
    neighbors: list[NeighborSnapshot] | None
    error: str = ""


def _is_ip(value: str) -> bool:
    parts = (value or "").split(".")
    if len(parts) != 4:
        return False
    return all(part.isdigit() and 0 <= int(part) <= 255 for part in parts)


def _display_mac(mac: str) -> str:
    if len(mac) == 12:
        return ":".join(mac[index : index + 2] for index in range(0, 12, 2)).upper()
    return mac


def _peer_indexes(db: Session) -> tuple[dict[int, Device], dict[str, int], dict[str, int], dict[str, int]]:
    devices = {device.id: device for device in db.query(Device).all()}
    mac_map: dict[str, int] = {}
    for device_id, mac in db.query(Interface.device_id, Interface.mac_address).all():
        text = normalize_mac(mac)
        if len(text) >= 12:
            mac_map.setdefault(text, device_id)
    ip_map: dict[str, int] = {}
    for device_id, address in db.query(RouterAddress.device_id, RouterAddress.address).all():
        addr = (address or "").split("/", 1)[0].strip()
        if addr:
            ip_map.setdefault(addr, device_id)
    name_map: dict[str, int] = {}
    for device in devices.values():
        host = (device.host or "").strip()
        if _is_ip(host):
            ip_map.setdefault(host, device.id)
        identity = (device.identity or "").strip().lower()
        if identity:
            name_map.setdefault(identity, device.id)
        name = (device.name or "").strip().lower()
        if name:
            name_map.setdefault(name, device.id)
    return devices, mac_map, ip_map, name_map


def _match_peer(
    row: NeighborSnapshot,
    observer_id: int,
    devices: dict[int, Device],
    mac_map: dict[str, int],
    ip_map: dict[str, int],
    name_map: dict[str, int],
) -> tuple[int | None, str, str]:
    mac = normalize_mac(row.mac_address)
    if len(mac) >= 12 and mac_map.get(mac) not in (None, observer_id):
        peer_id = mac_map[mac]
        return peer_id, f"device:{peer_id}", devices[peer_id].name
    address = (row.address or "").strip()
    if address and ip_map.get(address) not in (None, observer_id):
        peer_id = ip_map[address]
        return peer_id, f"device:{peer_id}", devices[peer_id].name
    identity = (row.identity or "").strip().lower()
    if identity and name_map.get(identity) not in (None, observer_id):
        peer_id = name_map[identity]
        return peer_id, f"device:{peer_id}", devices[peer_id].name
    if identity:
        return None, f"name:{identity}", row.identity
    if mac:
        return None, f"mac:{mac}", row.address or _display_mac(mac)
    if address:
        return None, f"addr:{address}", row.address
    return None, "", ""


def _scan(device_id: int, name: str, creds) -> _Scan:
    try:
        neighbors = connector_for_credentials(creds).neighbors()
        return _Scan(device_id=device_id, name=name, neighbors=neighbors)
    except MikrotikError as exc:
        return _Scan(device_id=device_id, name=name, neighbors=None, error=exc.message)
    except Exception as exc:  # keep discovery resilient for one bad router
        return _Scan(device_id=device_id, name=name, neighbors=None, error=str(exc))


def discover_site(db: Session, site: Site, *, online_only: bool = False) -> dict:
    """Fetch /ip/neighbors from every enabled router at a site and store observations."""
    devices = (
        db.query(Device)
        .filter(Device.site_id == site.id, Device.enabled.is_(True))
        .order_by(Device.name)
        .all()
    )
    if online_only:
        devices = [device for device in devices if device.status == "online"]

    scans: list[_Scan] = []
    if devices:
        work = [(device.id, device.name, credentials_from_device(device)) for device in devices]
        with ThreadPoolExecutor(max_workers=min(MAX_DISCOVERY_WORKERS, len(work))) as pool:
            scans = list(pool.map(lambda item: _scan(*item), work))

    now = utcnow()
    known, mac_map, ip_map, name_map = _peer_indexes(db)
    existing = {
        (row.device_id, row.interface, row.peer_key): row
        for row in db.query(TopologyLink)
        .filter(TopologyLink.site_id == site.id, TopologyLink.source == "discovery")
        .all()
    }

    results = []
    for scan in scans:
        if scan.neighbors is None:
            results.append(
                {"device_id": scan.device_id, "name": scan.name, "ok": False, "error": scan.error, "neighbors": 0}
            )
            continue
        seen: set[tuple[str, str]] = set()
        count = 0
        for row in scan.neighbors:
            peer_device_id, peer_key, peer_name = _match_peer(row, scan.device_id, known, mac_map, ip_map, name_map)
            if not peer_key or peer_device_id == scan.device_id:
                continue
            key = (row.interface, peer_key)
            if key in seen:
                continue
            seen.add(key)
            link = existing.get((scan.device_id, row.interface, peer_key))
            if link is None:
                link = TopologyLink(
                    site_id=site.id,
                    device_id=scan.device_id,
                    interface=row.interface,
                    peer_key=peer_key,
                    source="discovery",
                )
                db.add(link)
                existing[(scan.device_id, row.interface, peer_key)] = link
            if link.peer_device_id != peer_device_id:
                link.peer_interface = ""
            link.peer_device_id = peer_device_id
            link.peer_name = peer_name
            link.peer_address = row.address
            link.peer_mac = row.mac_address
            link.peer_platform = row.platform or row.board
            link.discovered_by = row.discovered_by
            link.last_seen_at = now
            count += 1
        for (device_id, interface, peer_key), link in list(existing.items()):
            if device_id == scan.device_id and (interface, peer_key) not in seen:
                db.delete(link)
                del existing[(device_id, interface, peer_key)]
        results.append(
            {"device_id": scan.device_id, "name": scan.name, "ok": True, "error": "", "neighbors": count}
        )

    db.flush()
    _infer_peer_interfaces(db, site.id)
    db.commit()
    return {"devices": results, "scanned_at": iso(now)}


def _infer_peer_interfaces(db: Session, site_id: int) -> None:
    rows = (
        db.query(TopologyLink)
        .filter(
            TopologyLink.site_id == site_id,
            TopologyLink.source == "discovery",
            TopologyLink.peer_device_id.isnot(None),
        )
        .all()
    )
    mac_index: dict[tuple[int, str], str] = {}
    for device_id, mac, name in db.query(Interface.device_id, Interface.mac_address, Interface.name).all():
        text = normalize_mac(mac)
        if text:
            mac_index.setdefault((device_id, text), name)
    for row in rows:
        row.peer_interface = mac_index.get((row.peer_device_id, normalize_mac(row.peer_mac)), "")


def link_dict(row: TopologyLink, devices: dict[int, Device]) -> dict:
    peer = devices.get(row.peer_device_id) if row.peer_device_id else None
    return {
        "id": row.id,
        "device_id": row.device_id,
        "device_name": devices[row.device_id].name if row.device_id in devices else "",
        "interface": row.interface,
        "peer_device_id": row.peer_device_id,
        "peer_device_name": peer.name if peer else None,
        "peer_interface": row.peer_interface,
        "peer_name": row.peer_name,
        "peer_address": row.peer_address,
        "peer_mac": row.peer_mac,
        "peer_platform": row.peer_platform,
        "source": row.source,
        "discovered_by": row.discovered_by or "",
        "last_seen_at": iso(row.last_seen_at),
    }


def _shared_segment(rows: list[TopologyLink]) -> bool:
    """LLDP is filtered by bridges while CDP/MNDP are flooded, so an adjacency
    seen only through CDP/MNDP is usually a shared L2 segment, not a direct cable."""
    return not any("lldp" in (row.discovered_by or "").lower() for row in rows)


def _interface_status(
    device: Device | None,
    interface_name: str,
    interfaces: dict[tuple[int, str], Interface],
) -> str:
    if device is None:
        return "unknown"
    if device.status == "offline":
        return "down"
    if not interface_name:
        return "unknown"
    iface = interfaces.get((device.id, interface_name))
    if iface is None:
        return "unknown"
    if iface.disabled or not iface.running:
        return "down"
    return "up"


def _combine_status(states: list[str]) -> str:
    if "down" in states:
        return "down"
    if "unknown" in states:
        return "unknown"
    return "up"


def _port_info(
    device_id: int,
    interface_name: str,
    interfaces: dict[tuple[int, str], Interface],
) -> dict:
    iface = interfaces.get((device_id, interface_name)) if interface_name else None
    if iface is None:
        return {"known": False, "speed_bps": 0, "rx_bps": 0.0, "tx_bps": 0.0, "util_pct": None}
    speed = int(iface.speed_bps or 0)
    rx = float(iface.rx_bps or 0.0)
    tx = float(iface.tx_bps or 0.0)
    peak = max(rx, tx)
    return {
        "known": True,
        "speed_bps": speed,
        "rx_bps": round(rx, 1),
        "tx_bps": round(tx, 1),
        "util_pct": round(peak / speed * 100, 1) if speed > 0 else None,
    }


def _port_fields(prefix: str, info: dict) -> dict:
    return {
        f"{prefix}_interface_known": info["known"],
        f"{prefix}_speed_bps": info["speed_bps"],
        f"{prefix}_rx_bps": info["rx_bps"],
        f"{prefix}_tx_bps": info["tx_bps"],
        f"{prefix}_util_pct": info["util_pct"],
    }


def site_topology(db: Session, site: Site) -> dict:
    devices = (
        db.query(Device).filter(Device.site_id == site.id).order_by(Device.name).all()
    )
    devices_by_id = {device.id: device for device in db.query(Device).all()}
    site_device_ids = {device.id for device in devices}
    interfaces = {
        (iface.device_id, iface.name): iface
        for iface in db.query(Interface).filter(Interface.device_id.in_(site_device_ids)).all()
    }
    alert_counts = {
        device_id: count
        for device_id, count in db.query(Alert.device_id, func.count(Alert.id))
        .filter(Alert.status.in_(["open", "acknowledged"]), Alert.device_id.in_(site_device_ids))
        .group_by(Alert.device_id)
        .all()
    }

    link_rows = (
        db.query(TopologyLink)
        .filter(TopologyLink.site_id == site.id)
        .order_by(TopologyLink.source.desc(), TopologyLink.id)
        .all()
    )
    manual_rows = [row for row in link_rows if row.source == "manual"]
    manual_endpoints = {
        frozenset({(row.device_id, row.interface), (row.peer_device_id, row.peer_interface)})
        for row in manual_rows
        if row.peer_device_id is not None and row.interface and row.peer_interface
    }

    def node_id(device_id: int) -> str:
        return f"dev-{device_id}" if device_id in site_device_ids else f"ext-dev-{device_id}"

    nodes: dict[str, dict] = {}
    for device in devices:
        nodes[f"dev-{device.id}"] = {
            "id": f"dev-{device.id}",
            "kind": "router",
            "device_id": device.id,
            "name": device.name,
            "status": device.status,
            "address": device.host,
            "model": device.model or device.board_name,
            "site_name": site.name,
            "open_alerts": alert_counts.get(device.id, 0),
        }

    def external_node(key: str, name: str, address: str, mac: str, platform: str = "") -> dict:
        node_id_value = f"ext::{key}"
        node = nodes.get(node_id_value)
        if node is None:
            node = {
                "id": node_id_value,
                "kind": "external",
                "device_id": None,
                "name": name or address or mac or "Unknown neighbour",
                "status": "unknown",
                "address": address,
                "model": platform,
                "site_name": "",
                "open_alerts": 0,
            }
            nodes[node_id_value] = node
        elif not node.get("address") and address:
            node["address"] = address
        return node

    def remote_node(device: Device) -> dict:
        node_id_value = node_id(device.id)
        node = nodes.get(node_id_value)
        if node is None:
            node = {
                "id": node_id_value,
                "kind": "external",
                "device_id": None,
                "name": device.name,
                "status": device.status,
                "address": device.host,
                "model": device.model or device.board_name,
                "site_name": device.site.name if device.site else "",
                "open_alerts": 0,
            }
            nodes[node_id_value] = node
        return node

    def endpoint(device_id: int, interface_name: str) -> tuple[dict, str]:
        device = devices_by_id.get(device_id)
        if device is None:
            return external_node(f"missing:{device_id}", f"Device {device_id}", "", ""), interface_name
        if device.id in site_device_ids:
            return nodes[f"dev-{device.id}"], interface_name
        return remote_node(device), interface_name

    edges: list[dict] = []
    edge_keys: set[tuple] = set()

    for row in manual_rows:
        if row.peer_device_id is None:
            continue
        pair_key = (min(row.device_id, row.peer_device_id), max(row.device_id, row.peer_device_id), "manual", row.id)
        if pair_key in edge_keys:
            continue
        edge_keys.add(pair_key)
        source_node, _ = endpoint(row.device_id, row.interface)
        target_node, _ = endpoint(row.peer_device_id, row.peer_interface)
        states = [
            _interface_status(devices_by_id.get(row.device_id), row.interface, interfaces),
            _interface_status(devices_by_id.get(row.peer_device_id), row.peer_interface, interfaces),
        ]
        edges.append(
            {
                "id": f"manual-{row.id}",
                "source": source_node["id"],
                "target": target_node["id"],
                "source_interface": row.interface,
                "target_interface": row.peer_interface,
                "mode": "manual",
                "status": _combine_status(states),
                "shared_segment": False,
                "peer_name": row.peer_name,
                "peer_address": row.peer_address,
                "last_seen_at": iso(row.last_seen_at),
                **_port_fields("source", _port_info(row.device_id, row.interface, interfaces)),
                **_port_fields("target", _port_info(row.peer_device_id, row.peer_interface, interfaces)),
            }
        )

    discovered_groups: dict[tuple, list[TopologyLink]] = {}
    for row in link_rows:
        if row.source != "discovery":
            continue
        if row.peer_device_id is not None:
            endpoints = frozenset({(row.device_id, row.interface), (row.peer_device_id, row.peer_interface)})
            if endpoints in manual_endpoints:
                continue
            discovered_groups.setdefault(("pair", endpoints, ""), []).append(row)
        else:
            discovered_groups.setdefault(("ext", row.device_id, f"{row.interface}:{row.peer_key}"), []).append(row)

    for (kind, first, second), rows in discovered_groups.items():
        rows.sort(key=lambda item: (not bool(item.peer_interface), item.id))
        primary = rows[0]
        if kind == "pair":
            peer_interface = primary.peer_interface
            if not peer_interface:
                for other in rows[1:]:
                    if other.device_id == primary.peer_device_id and other.interface:
                        peer_interface = other.interface
                        break
            target_device_id = primary.peer_device_id
            assert target_device_id is not None
            source_node, _ = endpoint(primary.device_id, primary.interface)
            target_node, _ = endpoint(target_device_id, peer_interface)
            states = [
                _interface_status(devices_by_id.get(primary.device_id), primary.interface, interfaces),
                _interface_status(devices_by_id.get(target_device_id), peer_interface, interfaces),
            ]
            status = _combine_status(states)
            edge_id = f"disc-{primary.id}"
            last_seen = max((row.last_seen_at for row in rows), default=None)
            peer_name = devices_by_id[target_device_id].name if target_device_id in devices_by_id else primary.peer_name
            peer_address = primary.peer_address
        else:
            source_node, _ = endpoint(primary.device_id, primary.interface)
            target_node = external_node(
                primary.peer_key,
                primary.peer_name,
                primary.peer_address,
                primary.peer_mac,
                primary.peer_platform,
            )
            peer_interface = ""
            status = _interface_status(devices_by_id.get(primary.device_id), primary.interface, interfaces)
            edge_id = f"disc-{primary.id}"
            last_seen = primary.last_seen_at
            peer_name = primary.peer_name
            peer_address = primary.peer_address
            target_device_id = None

        edges.append(
            {
                "id": edge_id,
                "source": source_node["id"],
                "target": target_node["id"],
                "source_interface": primary.interface,
                "target_interface": peer_interface,
                "mode": "discovered",
                "status": status,
                "shared_segment": _shared_segment(rows),
                "peer_name": peer_name,
                "peer_address": peer_address,
                "last_seen_at": iso(last_seen),
                **_port_fields("source", _port_info(primary.device_id, primary.interface, interfaces)),
                **_port_fields(
                    "target",
                    _port_info(target_device_id, peer_interface, interfaces)
                    if target_device_id is not None
                    else _port_info(0, "", interfaces),
                ),
            }
        )

    discovered_at = max(
        (row.last_seen_at for row in link_rows if row.source == "discovery"),
        default=None,
    )
    down_edges = sum(1 for edge in edges if edge["status"] == "down")
    return {
        "site": site_dict(site),
        "nodes": sorted(nodes.values(), key=lambda node: (node["kind"] != "router", node["name"].lower())),
        "edges": edges,
        "links": [link_dict(row, devices_by_id) for row in link_rows],
        "discovered_at": iso(discovered_at),
        "counts": {
            "routers": len(devices),
            "external": sum(1 for node in nodes.values() if node["kind"] == "external"),
            "links": len(edges),
            "down": down_edges,
        },
    }
