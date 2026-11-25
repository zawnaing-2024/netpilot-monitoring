import re
from collections import Counter
from dataclasses import dataclass, field


class MikrotikError(Exception):
    def __init__(self, message: str, *, auth_failed: bool = False):
        super().__init__(message)
        self.message = message
        self.auth_failed = auth_failed


@dataclass
class Credentials:
    host: str
    username: str
    password: str
    protocol: str = "rest"  # rest | api
    port: int | None = None
    verify_tls: bool = False
    timeout: float = 10.0


@dataclass
class InterfaceSnapshot:
    routeros_id: str = ""
    name: str = ""
    iface_type: str = ""
    mac_address: str = ""
    comment: str = ""
    running: bool = False
    disabled: bool = False
    rx_bytes: int = 0
    tx_bytes: int = 0
    rx_errors: int = 0
    tx_errors: int = 0
    rx_drops: int = 0
    tx_drops: int = 0
    speed_bps: int = 0
    sfp_present: bool = False
    sfp_known: bool = False
    sfp_vendor: str = ""
    sfp_part_number: str = ""
    sfp_wavelength: str = ""
    sfp_rx_power: float | None = None
    sfp_tx_power: float | None = None
    sfp_temperature: float | None = None
    sfp_rx_loss: bool = False
    sfp_tx_fault: bool = False


@dataclass
class LogSnapshot:
    ts_raw: str
    topic: str
    message: str
    severity: str = "info"


@dataclass
class RouterAddressSnapshot:
    address: str
    network: str = ""
    interface: str = ""
    dynamic: bool = False
    disabled: bool = False
    comment: str = ""


@dataclass
class DhcpLeaseSnapshot:
    address: str
    mac_address: str = ""
    host_name: str = ""
    server: str = ""
    status: str = ""
    dynamic: bool = False
    disabled: bool = False


@dataclass
class ArpEntrySnapshot:
    address: str
    mac_address: str = ""
    interface: str = ""
    dynamic: bool = False
    complete: bool = True
    disabled: bool = False


@dataclass
class IpUsageSnapshot:
    leases: list[DhcpLeaseSnapshot] | None = None
    arp: list[ArpEntrySnapshot] | None = None


@dataclass
class NeighborSnapshot:
    interface: str = ""
    identity: str = ""
    address: str = ""
    mac_address: str = ""
    platform: str = ""
    version: str = ""
    board: str = ""
    discovered_by: str = ""


@dataclass
class RouteSnapshot:
    dst_address: str
    routeros_id: str = ""
    gateway: str = ""
    distance: int | None = None
    active: bool = False
    dynamic: bool = False
    disabled: bool = False
    static: bool = False
    connect: bool = False
    pref_src: str = ""
    routing_table: str = ""
    comment: str = ""
    protocol: str = ""


@dataclass
class NatRuleSnapshot:
    routeros_id: str = ""
    chain: str = ""
    action: str = ""
    protocol: str = ""
    src_address: str = ""
    dst_address: str = ""
    dst_port: str = ""
    in_interface: str = ""
    out_interface: str = ""
    to_addresses: str = ""
    to_ports: str = ""
    comment: str = ""
    disabled: bool = False
    dynamic: bool = False
    packets: int = 0
    bytes: int = 0
    order_index: int = 0


@dataclass
class SystemSnapshot:
    identity: str = ""
    board_name: str = ""
    model: str = ""
    serial_number: str = ""
    routeros_version: str = ""
    cpu_load: float | None = None
    memory_used_pct: float | None = None
    total_memory: int | None = None
    free_memory: int | None = None
    uptime_seconds: int | None = None
    temperature: float | None = None
    interfaces: list[InterfaceSnapshot] = field(default_factory=list)
    logs: list[LogSnapshot] = field(default_factory=list)
    addresses: list[RouterAddressSnapshot] | None = None
    routes: list[RouteSnapshot] | None = None
    nat_rules: list[NatRuleSnapshot] | None = None


def to_int(value, default: int = 0) -> int:
    if value is None:
        return default
    if isinstance(value, bool):
        return int(value)
    try:
        return int(float(str(value)))
    except (TypeError, ValueError):
        return default


def to_float(value, default: float | None = None) -> float | None:
    if value is None or value == "":
        return default
    try:
        return float(str(value))
    except (TypeError, ValueError):
        return default


def to_bool(value) -> bool:
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() in {"true", "yes", "1", "on", "enabled", "running"}


UPTIME_UNITS_RE = re.compile(r"^(?:(\d+)w)?(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$")
UPTIME_COLON_RE = re.compile(r"(?:(\d+)w)?(?:(\d+)d)?(?:(\d+):)?(\d+):(\d+)")


def parse_uptime(value) -> int | None:
    """Parse RouterOS uptime strings such as 1w3d5h1m9s, 1w2d13:24:52 or 00:05:41."""
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        return int(value)
    text = str(value).strip()
    if text.isdigit():
        return int(text)
    match = UPTIME_UNITS_RE.fullmatch(text)
    if match and any(match.groups()):
        weeks, days, hours, minutes, seconds = (int(g) if g else 0 for g in match.groups())
        return weeks * 604800 + days * 86400 + hours * 3600 + minutes * 60 + seconds
    match = UPTIME_COLON_RE.search(text)
    if not match:
        return None
    weeks, days, hours, minutes, seconds = (int(g) if g else 0 for g in match.groups())
    return weeks * 604800 + days * 86400 + hours * 3600 + minutes * 60 + seconds


def severity_from_topics(topics: str, message: str = "") -> str:
    topics = (topics or "").lower()
    message = (message or "").lower()
    if "critical" in topics or "error" in topics:
        return "error"
    if "warning" in topics:
        return "warning"
    if any(word in message for word in ("link down", "link up", "authentication failed", "loop detected")):
        return "warning"
    return "info"


TRACEROUTE_MAX_HOPS = 15


def apply_sfp_metrics(interfaces: list[InterfaceSnapshot], monitor_rows) -> None:
    """Attach /interface/ethernet/monitor optical diagnostics to SFP ports."""
    by_name = {iface.name: iface for iface in interfaces}
    for row in monitor_rows or []:
        if not isinstance(row, dict):
            continue
        iface = by_name.get(str(row.get("name", "")))
        if iface is None:
            continue
        speed = parse_rate_bps(row.get("rate"))
        if speed:
            iface.speed_bps = speed
        if "sfp-module-present" not in row:
            continue
        present = to_bool(row.get("sfp-module-present"))
        iface.sfp_known = True
        iface.sfp_present = present
        if not present:
            continue
        iface.sfp_vendor = str(row.get("sfp-vendor-name", "") or "")
        iface.sfp_part_number = str(row.get("sfp-vendor-part-number", "") or "")
        iface.sfp_wavelength = str(row.get("sfp-wavelength", "") or "")
        iface.sfp_rx_power = to_float(row.get("sfp-rx-power"))
        iface.sfp_tx_power = to_float(row.get("sfp-tx-power"))
        iface.sfp_temperature = to_float(row.get("sfp-temperature"))
        iface.sfp_rx_loss = to_bool(row.get("sfp-rx-loss"))
        iface.sfp_tx_fault = to_bool(row.get("sfp-tx-fault"))


def parse_addresses(rows) -> list[RouterAddressSnapshot]:
    addresses = []
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        address = str(row.get("address", "") or "")
        if not address:
            continue
        addresses.append(
            RouterAddressSnapshot(
                address=address,
                network=str(row.get("network", "") or ""),
                interface=str(row.get("interface", "") or ""),
                dynamic=to_bool(row.get("dynamic", False)),
                disabled=to_bool(row.get("disabled", False)),
                comment=str(row.get("comment", "") or ""),
            )
        )
    return addresses


def parse_dhcp_leases(rows) -> list[DhcpLeaseSnapshot]:
    leases = []
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        address = str(row.get("address", "") or "").split("/", 1)[0].strip()
        if not address:
            continue
        leases.append(
            DhcpLeaseSnapshot(
                address=address,
                mac_address=str(row.get("mac-address", "") or ""),
                host_name=str(row.get("host-name", "") or ""),
                server=str(row.get("server", "") or ""),
                status=str(row.get("status", "") or "").lower(),
                dynamic=to_bool(row.get("dynamic", False)),
                disabled=to_bool(row.get("disabled", False)),
            )
        )
    return leases


def parse_arp_entries(rows) -> list[ArpEntrySnapshot]:
    entries = []
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        address = str(row.get("address", "") or "").split("/", 1)[0].strip()
        if not address:
            continue
        entries.append(
            ArpEntrySnapshot(
                address=address,
                mac_address=str(row.get("mac-address", "") or ""),
                interface=str(row.get("interface", "") or ""),
                dynamic=to_bool(row.get("dynamic", False)),
                complete=to_bool(row.get("complete", True)),
                disabled=to_bool(row.get("disabled", False)),
            )
        )
    return entries


def normalize_mac(value: str) -> str:
    return re.sub(r"[^0-9a-f]", "", (value or "").lower())


def parse_neighbors(rows) -> list[NeighborSnapshot]:
    """Parse /ip/neighbor rows advertised over MNDP, CDP or LLDP."""
    neighbors = []
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        identity = str(row.get("identity", "") or "").strip()
        address = str(row.get("address4") or row.get("address") or "").split("/", 1)[0].strip()
        if ":" in address:
            address = ""
        mac_address = normalize_mac(str(row.get("mac-address", "") or ""))
        if not (identity or address or mac_address):
            continue
        interface = str(row.get("interface", "") or "").split(",", 1)[0].strip()
        neighbors.append(
            NeighborSnapshot(
                interface=interface,
                identity=identity,
                address=address,
                mac_address=mac_address,
                platform=str(row.get("platform", "") or ""),
                version=str(row.get("version", "") or ""),
                board=str(row.get("board", "") or ""),
                discovered_by=str(row.get("discovered-by", "") or ""),
            )
        )
    return neighbors


def route_protocol(row: dict) -> str:
    for key, protocol in (
        ("bgp", "bgp"),
        ("bgp-net", "bgp"),
        ("bgp-mpls-vpn", "bgp"),
        ("ospf", "ospf"),
        ("isis", "isis"),
        ("rip", "rip"),
        ("dhcp", "dhcp"),
        ("vpn", "vpn"),
        ("modem", "modem"),
        ("slaac", "slaac"),
        ("evpn", "evpn"),
    ):
        if to_bool(row.get(key)):
            return protocol
    if to_bool(row.get("connect")):
        return "connected"
    if to_bool(row.get("static")):
        return "static"
    if to_bool(row.get("dynamic")):
        return "dynamic"
    return ""


def needs_route_protocols(routes: list[RouteSnapshot]) -> bool:
    return any(
        route.dynamic and not route.connect and not route.static and route.protocol in ("", "dynamic")
        for route in routes
    )


def augment_route_protocols(routes: list[RouteSnapshot], rows) -> list[RouteSnapshot]:
    metadata = {
        str(row.get(".id", "")): row
        for row in rows or []
        if isinstance(row, dict) and row.get(".id")
    }
    if not metadata:
        return routes
    for route in routes:
        row = metadata.get(route.routeros_id)
        if row is None:
            continue
        protocol = route_protocol(row)
        if protocol and protocol != "dynamic":
            route.protocol = protocol
    return routes


def parse_routes(rows) -> list[RouteSnapshot]:
    routes = []
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        dst_address = str(row.get("dst-address", "") or "")
        if not dst_address:
            continue
        distance_raw = row.get("distance")
        routes.append(
            RouteSnapshot(
                dst_address=dst_address,
                routeros_id=str(row.get(".id", "") or ""),
                gateway=str(row.get("gateway", "") or ""),
                distance=to_int(distance_raw, 0) if distance_raw not in (None, "") else None,
                active=to_bool(row.get("active", False)),
                dynamic=to_bool(row.get("dynamic", False)),
                disabled=to_bool(row.get("disabled", False)),
                static=to_bool(row.get("static", False)),
                connect=to_bool(row.get("connect", False)),
                pref_src=str(row.get("pref-src", "") or ""),
                routing_table=str(row.get("routing-table", "") or ""),
                comment=str(row.get("comment", "") or ""),
                protocol=route_protocol(row),
            )
        )
    return routes


def parse_nat_rules(rows) -> list[NatRuleSnapshot]:
    rules = []
    for index, row in enumerate(rows or []):
        if not isinstance(row, dict):
            continue
        rules.append(
            NatRuleSnapshot(
                routeros_id=str(row.get(".id", "") or f"idx-{index}"),
                chain=str(row.get("chain", "") or ""),
                action=str(row.get("action", "") or ""),
                protocol=str(row.get("protocol", "") or ""),
                src_address=str(row.get("src-address", "") or ""),
                dst_address=str(row.get("dst-address", "") or ""),
                dst_port=str(row.get("dst-port", "") or ""),
                in_interface=str(row.get("in-interface", "") or ""),
                out_interface=str(row.get("out-interface", "") or ""),
                to_addresses=str(row.get("to-addresses", "") or ""),
                to_ports=str(row.get("to-ports", "") or ""),
                comment=str(row.get("comment", "") or ""),
                disabled=to_bool(row.get("disabled", False)),
                dynamic=to_bool(row.get("dynamic", False)),
                packets=to_int(row.get("packets")),
                bytes=to_int(row.get("bytes")),
                order_index=index,
            )
        )
    return rules


def summarize_routes(routes: list[RouteSnapshot]) -> dict:
    protocols = Counter((route.protocol or "other") for route in routes)
    return {
        "total": len(routes),
        "active": sum(1 for route in routes if route.active),
        "disabled": sum(1 for route in routes if route.disabled),
        "dynamic": sum(1 for route in routes if route.dynamic),
        "static": sum(1 for route in routes if route.static),
        "connected": sum(1 for route in routes if route.connect),
        "protocols": dict(protocols),
    }


def _format_ms(value) -> str:
    text = str(value).strip() if value is not None else ""
    if not text:
        return ""
    try:
        return f"{float(text):.1f} ms"
    except ValueError:
        return text


def _format_loss(value) -> str:
    text = str(value).strip() if value is not None else ""
    if not text:
        return ""
    return text if text.endswith("%") else f"{text}%"


def normalize_traceroute(rows, target: str = "") -> dict:
    """RouterOS returns one row per hop per probe round (".section"); the last round is the full path."""
    entries = [row for row in rows or [] if isinstance(row, dict)]
    if not entries:
        return {"rows": [], "summary": {"target": target, "hops": "0"}, "raw": []}

    rounds: dict[str, list] = {}
    for row in entries:
        rounds.setdefault(str(row.get(".section", "0")), []).append(row)

    def section_key(name: str) -> int:
        return int(name) if name.isdigit() else -1

    final = rounds[max(rounds, key=section_key)]
    hops = []
    for index, row in enumerate(final, start=1):
        host = str(row.get("address", "") or "")
        hops.append(
            {
                "hop": str(index),
                "host": host or "*",
                "loss": _format_loss(row.get("loss")),
                "sent": str(row.get("sent", "") if row.get("sent") is not None else ""),
                "last": _format_ms(row.get("last")),
                "avg": _format_ms(row.get("avg")),
                "best": _format_ms(row.get("best")),
                "worst": _format_ms(row.get("worst")),
                "status": str(row.get("status", "") or ""),
            }
        )
    return {
        "rows": hops,
        "summary": {"target": target, "hops": str(len(hops)), "last hop": hops[-1]["host"]},
        "raw": entries,
    }


def parse_rate_bps(value) -> int:
    """Parse RouterOS link-rate strings such as '1Gbps' or '100Mbps' into bits/s."""
    text = str(value or "").strip()
    match = re.fullmatch(r"([\d.]+)\s*([KMGT]?)bps", text, re.IGNORECASE)
    if not match:
        return 0
    try:
        number = float(match.group(1))
    except ValueError:
        return 0
    multiplier = {"": 1, "K": 1_000, "M": 1_000_000, "G": 1_000_000_000, "T": 1_000_000_000_000}
    return int(number * multiplier[match.group(2).upper()])


@dataclass
class TorchFlow:
    src_host: str = ""
    dst_host: str = ""
    protocol: str = ""
    src_port: int | None = None
    dst_port: int | None = None
    rx_bps: float = 0
    tx_bps: float = 0


def _split_host_port(value) -> tuple[str, int | None]:
    text = str(value or "").strip()
    if not text:
        return "", None
    if text.count(":") == 1:
        host, _, port = text.partition(":")
        if port.isdigit():
            return host, int(port)
    return text, None


def torch_port(value) -> int | None:
    """RouterOS reports ports as '443' or '443 (https)'."""
    text = str(value or "").strip().split(" ", 1)[0]
    return int(text) if text.isdigit() else None


def torch_rate(value) -> float:
    """Torch reports rates as bit/s numbers or strings such as '1.4Mbps'."""
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value or "").strip()
    match = re.fullmatch(r"([\d.]+)\s*([KMGT]?)bps", text, re.IGNORECASE)
    if match:
        try:
            number = float(match.group(1))
        except ValueError:
            return 0.0
        multiplier = {"": 1, "K": 1_000, "M": 1_000_000, "G": 1_000_000_000, "T": 1_000_000_000_000}
        return number * multiplier[match.group(2).upper()]
    try:
        return float(text)
    except ValueError:
        return 0.0


def torch_snapshot_rows(rows) -> list[dict]:
    """REST torch streams one full flow list per elapsed second in ".section"."""
    entries = [row for row in rows or [] if isinstance(row, dict)]
    if not entries:
        return []

    def numeric_section(row) -> int:
        text = str(row.get(".section", "0"))
        return int(text) if text.isdigit() else -1

    groups: dict[int, list[dict]] = {}
    for row in entries:
        groups.setdefault(numeric_section(row), []).append(row)

    with_hosts = {
        section: [row for row in group if row.get("src-address") or row.get("dst-address")]
        for section, group in groups.items()
    }
    candidates = {section: group for section, group in with_hosts.items() if group} or groups
    # The final second is sometimes a partial tail with near-zero rates; the round
    # with the most flow rows is the best representative snapshot.
    chosen = max(candidates, key=lambda section: (len(candidates[section]), section))

    seen = set()
    unique = []
    for row in candidates[chosen]:
        key = tuple(sorted((name, str(value)) for name, value in row.items() if name != ".section"))
        if key in seen:
            continue
        seen.add(key)
        unique.append(row)
    return unique


def parse_torch_rows(rows) -> list[TorchFlow]:
    flows: list[TorchFlow] = []
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        src_host, src_address_port = _split_host_port(row.get("src-address"))
        dst_host, dst_address_port = _split_host_port(row.get("dst-address"))
        src_port = src_address_port if src_address_port is not None else torch_port(row.get("src-port"))
        dst_port = dst_address_port if dst_address_port is not None else torch_port(row.get("dst-port") or row.get("port"))
        flows.append(
            TorchFlow(
                src_host=src_host,
                dst_host=dst_host,
                protocol=str(row.get("protocol") or row.get("ip-protocol") or "").lower(),
                src_port=src_port,
                dst_port=dst_port,
                rx_bps=torch_rate(row.get("rx")),
                tx_bps=torch_rate(row.get("tx")),
            )
        )
    return flows


def rest_base_url(host: str, port: int | None) -> str:
    text = (host or "").strip().rstrip("/")
    if text.startswith("http://") or text.startswith("https://"):
        scheme, _, remainder = text.partition("://")
        if "/" in remainder:
            remainder = remainder.split("/", 1)[0]
        hostname, _, embedded_port = remainder.partition(":")
        effective_port = port or (int(embedded_port) if embedded_port.isdigit() else None)
        if effective_port is None:
            effective_port = 443 if scheme == "https" else 80
        return f"{scheme}://{hostname}:{effective_port}"
    return f"https://{text}:{port or 443}"


def api_port(port: int | None) -> int:
    return port or 8728
