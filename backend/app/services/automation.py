import ipaddress
import json
import re

from sqlalchemy.orm import Session

from ..models import AutomationTemplate, ChangeProposal, Device, utcnow
from .collector import connector_for, credentials_from_device
from .mikrotik.base import ArpEntrySnapshot, DhcpLeaseSnapshot, MikrotikError

INTERFACE_RE = re.compile(r"^[A-Za-z0-9_.\-@]{1,64}$")
NAME_RE = re.compile(r"^[A-Za-z0-9_.\- ]{1,64}$")
PLACEHOLDER_RE = re.compile(r"\{\{\s*([A-Za-z_][A-Za-z0-9_]{0,31})\s*\}\}")
SCRIPT_MAX_LINES = 200
SCRIPT_MAX_CHARS = 20000

ACTION_CATALOG = [
    {
        "type": "interface.set_disabled",
        "label": "Enable / disable interface",
        "description": "Administratively shut down or bring up an interface on the router.",
        "risk": "medium",
        "params": [
            {"name": "interface", "label": "Interface name", "type": "text", "required": True, "placeholder": "ether2"},
            {"name": "disabled", "label": "Disable interface", "type": "boolean", "required": True, "default": True},
        ],
    },
    {
        "type": "interface.set_comment",
        "label": "Set interface comment",
        "description": "Update the comment field on an interface for documentation purposes.",
        "risk": "low",
        "params": [
            {"name": "interface", "label": "Interface name", "type": "text", "required": True, "placeholder": "ether1"},
            {"name": "comment", "label": "Comment", "type": "text", "required": True, "placeholder": "Uplink to ISP-A"},
        ],
    },
    {
        "type": "ip_address.add",
        "label": "Add IP address to interface",
        "description": "Assign a new IPv4/IPv6 address to an existing interface.",
        "risk": "medium",
        "params": [
            {"name": "address", "label": "Address with prefix", "type": "text", "required": True, "placeholder": "192.168.88.10/24"},
            {"name": "interface", "label": "Interface name", "type": "text", "required": True, "placeholder": "bridge"},
        ],
    },
    {
        "type": "dns.set",
        "label": "Set DNS servers",
        "description": "Replace the DNS servers RouterOS hands out to clients.",
        "risk": "medium",
        "params": [
            {"name": "servers", "label": "DNS servers (comma separated)", "type": "list", "required": True, "placeholder": "1.1.1.1,8.8.8.8"},
        ],
    },
    {
        "type": "static_route.add",
        "label": "Add static route",
        "description": "Create a static route for a destination network.",
        "risk": "medium",
        "params": [
            {"name": "dst_address", "label": "Destination network", "type": "text", "required": True, "placeholder": "10.20.0.0/16"},
            {"name": "gateway", "label": "Gateway", "type": "text", "required": True, "placeholder": "192.168.88.1"},
        ],
    },
    {
        "type": "system.identity.set",
        "label": "Set system identity",
        "description": "Rename the router identity shown in dashboards and logs.",
        "risk": "low",
        "params": [
            {"name": "name", "label": "Identity name", "type": "text", "required": True, "placeholder": "HQ-Core-Router"},
        ],
    },
]

_ACTION_MAP = {item["type"]: item for item in ACTION_CATALOG}


def catalog() -> list[dict]:
    return ACTION_CATALOG


def _clean_text(value, field: str, max_len: int = 255) -> str:
    text = str(value or "").strip()
    if not text:
        raise ValueError(f"{field} is required")
    if len(text) > max_len or "\n" in text or "\r" in text:
        raise ValueError(f"{field} is invalid")
    return text


def _clean_interface(value) -> str:
    text = _clean_text(value, "Interface name", 64)
    if not INTERFACE_RE.match(text):
        raise ValueError("Interface name contains unsupported characters")
    return text


def validate_params(action_type: str, params: dict) -> dict:
    if action_type not in _ACTION_MAP:
        raise ValueError(f"Unsupported action type: {action_type}")
    if not isinstance(params, dict):
        raise ValueError("Parameters must be an object")

    if action_type == "interface.set_disabled":
        disabled = params.get("disabled", True)
        if isinstance(disabled, str):
            disabled = disabled.strip().lower() in {"1", "true", "yes", "on"}
        return {"interface": _clean_interface(params.get("interface")), "disabled": bool(disabled)}

    if action_type == "interface.set_comment":
        return {"interface": _clean_interface(params.get("interface")), "comment": _clean_text(params.get("comment"), "Comment", 255)}

    if action_type == "ip_address.add":
        address = _clean_text(params.get("address"), "Address", 64)
        try:
            ipaddress.ip_interface(address)
        except ValueError as exc:
            raise ValueError("Address must be a valid IP with prefix, e.g. 192.168.88.10/24") from exc
        return {"address": address, "interface": _clean_interface(params.get("interface"))}

    if action_type == "dns.set":
        servers = params.get("servers")
        if isinstance(servers, str):
            servers = [part.strip() for part in servers.split(",")]
        if not isinstance(servers, list) or not servers or len(servers) > 4:
            raise ValueError("Provide between 1 and 4 DNS servers")
        cleaned = []
        for server in servers:
            try:
                cleaned.append(str(ipaddress.ip_address(str(server).strip())))
            except ValueError as exc:
                raise ValueError(f"Invalid DNS server address: {server}") from exc
        return {"servers": cleaned}

    if action_type == "static_route.add":
        dst = _clean_text(params.get("dst_address"), "Destination network", 64)
        try:
            dst_network = str(ipaddress.ip_network(dst, strict=False))
        except ValueError as exc:
            raise ValueError("Destination must be a valid network, e.g. 10.20.0.0/16") from exc
        gateway = _clean_text(params.get("gateway"), "Gateway", 64)
        try:
            str(ipaddress.ip_address(gateway))
        except ValueError as exc:
            raise ValueError("Gateway must be a valid IP address") from exc
        return {"dst_address": dst_network, "gateway": gateway}

    if action_type == "system.identity.set":
        name = _clean_text(params.get("name"), "Identity name", 64)
        if not NAME_RE.match(name):
            raise ValueError("Identity name contains unsupported characters")
        return {"name": name}

    raise ValueError(f"Unsupported action type: {action_type}")


def render_commands(action_type: str, params: dict) -> list[str]:
    if action_type == "interface.set_disabled":
        return [f"/interface set [find where name=\"{params['interface']}\"] disabled={'yes' if params['disabled'] else 'no'}"]
    if action_type == "interface.set_comment":
        return [f"/interface set [find where name=\"{params['interface']}\"] comment=\"{params['comment']}\""]
    if action_type == "ip_address.add":
        return [f"/ip address add address={params['address']} interface={params['interface']}"]
    if action_type == "dns.set":
        return [f"/ip dns set servers={','.join(params['servers'])}"]
    if action_type == "static_route.add":
        return [f"/ip route add dst-address={params['dst_address']} gateway={params['gateway']}"]
    if action_type == "system.identity.set":
        return [f"/system identity set name=\"{params['name']}\""]
    return []


def template_variables(body: str) -> list[str]:
    names: list[str] = []
    for match in PLACEHOLDER_RE.finditer(body or ""):
        name = match.group(1)
        if name not in names:
            names.append(name)
    return names


def render_template(body: str, values: dict[str, str]) -> str:
    missing: list[str] = []

    def replace(match: re.Match) -> str:
        name = match.group(1)
        value = str((values or {}).get(name, "")).strip()
        if not value:
            if name not in missing:
                missing.append(name)
            return match.group(0)
        return value

    rendered = PLACEHOLDER_RE.sub(replace, body or "")
    if missing:
        raise ValueError(f"Provide a value for: {', '.join(missing)}")
    return rendered


def clean_script(source: str) -> str:
    text = str(source or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not text:
        raise ValueError("The script is empty")
    if "\x00" in text:
        raise ValueError("The script contains invalid characters")
    if len(text) > SCRIPT_MAX_CHARS:
        raise ValueError(f"The script is limited to {SCRIPT_MAX_CHARS} characters")
    lines = text.split("\n")
    if len(lines) > SCRIPT_MAX_LINES:
        raise ValueError(f"The script is limited to {SCRIPT_MAX_LINES} lines")
    return "\n".join(line.rstrip() for line in lines)


def script_lines(source: str) -> list[str]:
    return [line for line in clean_script(source).split("\n") if line.strip()]


def _ip_value(value) -> int | None:
    try:
        parsed = ipaddress.ip_address(str(value).strip())
    except ValueError:
        return None
    return int(parsed) if parsed.version == 4 else None


def _usage_entries(
    addresses,
    leases: list[DhcpLeaseSnapshot] | None,
    arp: list[ArpEntrySnapshot] | None,
) -> list[tuple[int, str, dict]]:
    entries: list[tuple[int, str, dict]] = []
    for address in addresses:
        if address.disabled or address.dynamic:
            continue
        value = _ip_value(str(address.address).split("/", 1)[0])
        if value is not None:
            entries.append((value, "router", {"interface": address.interface}))
    for lease in leases or []:
        if lease.disabled or lease.status not in ("", "bound"):
            continue
        value = _ip_value(lease.address)
        if value is not None:
            entries.append(
                (
                    value,
                    "dhcp",
                    {"hostname": lease.host_name, "mac": lease.mac_address},
                )
            )
    for entry in arp or []:
        if entry.disabled or not entry.complete:
            continue
        value = _ip_value(entry.address)
        if value is not None:
            entries.append((value, "arp", {"mac": entry.mac_address, "interface": entry.interface}))
    return entries


def _free_ranges(first: int, last: int, used: list[int], limit: int = 50) -> tuple[list[dict], bool, int]:
    ranges: list[dict] = []
    cursor = first
    for value in used:
        if value < cursor:
            continue
        if value > cursor:
            ranges.append({"first": str(ipaddress.IPv4Address(cursor)), "last": str(ipaddress.IPv4Address(value - 1))})
            ranges[-1]["count"] = value - cursor
        cursor = value + 1
    if cursor <= last:
        ranges.append({"first": str(ipaddress.IPv4Address(cursor)), "last": str(ipaddress.IPv4Address(last))})
        ranges[-1]["count"] = last - cursor + 1
    total = len(ranges)
    return ranges[:limit], total > limit, total


def subnet_calculations(
    addresses,
    leases: list[DhcpLeaseSnapshot] | None = None,
    arp: list[ArpEntrySnapshot] | None = None,
) -> list[dict]:
    results: list[dict] = []
    entries = _usage_entries(addresses, leases, arp)
    source_order = {"router": 0, "dhcp": 1, "arp": 2}
    for address in addresses:
        if address.disabled or address.dynamic:
            continue
        try:
            interface = ipaddress.ip_interface(address.address)
        except ValueError:
            continue
        if interface.version != 4:
            continue
        network = interface.network
        if network.prefixlen >= 31:
            first = network.network_address
            last = network.broadcast_address
            usable = 2 if network.prefixlen == 31 else 1
        else:
            first = network.network_address + 1
            last = network.broadcast_address - 1
            usable = network.num_addresses - 2
        used: dict[str, dict] = {}
        for value, source, details in entries:
            if value < int(network.network_address) or value > int(network.broadcast_address):
                continue
            if network.prefixlen < 31 and value in (int(network.network_address), int(network.broadcast_address)):
                continue
            key = str(ipaddress.IPv4Address(value))
            item = used.setdefault(
                key,
                {"ip": key, "sources": [], "hostname": "", "mac": "", "interface": details.get("interface", "")},
            )
            if source not in item["sources"]:
                item["sources"].append(source)
            for field in ("hostname", "mac", "interface"):
                if not item[field] and details.get(field):
                    item[field] = details[field]
        used_ips = sorted(used.values(), key=lambda item: _ip_value(item["ip"]) or 0)
        for item in used_ips:
            item["sources"].sort(key=lambda name: source_order.get(name, 9))
        used_values = sorted(_ip_value(item["ip"]) or 0 for item in used_ips)
        ranges, truncated, range_total = _free_ranges(int(first), int(last), used_values)
        results.append(
            {
                "address": address.address,
                "ip": str(interface.ip),
                "interface": address.interface,
                "network": str(network.network_address),
                "cidr": str(network),
                "prefix": network.prefixlen,
                "first": str(first),
                "last": str(last),
                "broadcast": str(network.broadcast_address),
                "usable": usable,
                "used": used_ips,
                "used_count": len(used_ips),
                "free_count": max(usable - len(used_ips), 0),
                "free_ranges": ranges,
                "free_range_total": range_total,
                "free_ranges_truncated": truncated,
            }
        )
    results.sort(key=lambda item: (int(ipaddress.ip_address(item["network"])), item["prefix"]))
    return results


def create_script_proposal(
    db: Session,
    device: Device,
    source: str,
    username: str,
    template: AutomationTemplate | None = None,
) -> ChangeProposal:
    script = clean_script(source)
    params = {"source": script}
    if template is not None:
        params["template_id"] = template.id
        params["template_name"] = template.name
    proposal = ChangeProposal(
        device_id=device.id,
        action_type="script.run",
        params_json=json.dumps(params),
        commands_json=json.dumps(script_lines(script)),
        status="pending",
        requested_by=username,
        created_at=utcnow(),
        updated_at=utcnow(),
    )
    db.add(proposal)
    db.commit()
    db.refresh(proposal)
    return proposal


def create_proposal(db: Session, device: Device, action_type: str, params: dict, username: str) -> ChangeProposal:
    normalized = validate_params(action_type, params)
    proposal = ChangeProposal(
        device_id=device.id,
        action_type=action_type,
        params_json=json.dumps(normalized),
        commands_json=json.dumps(render_commands(action_type, normalized)),
        status="pending",
        requested_by=username,
        created_at=utcnow(),
        updated_at=utcnow(),
    )
    db.add(proposal)
    db.commit()
    db.refresh(proposal)
    return proposal


def approve_proposal(db: Session, proposal: ChangeProposal, username: str) -> ChangeProposal:
    if proposal.status != "pending":
        raise ValueError(f"Proposal is {proposal.status}, only pending proposals can be approved")
    proposal.status = "approved"
    proposal.approved_by = username
    proposal.updated_at = utcnow()
    db.commit()
    return proposal


def reject_proposal(db: Session, proposal: ChangeProposal) -> ChangeProposal:
    if proposal.status not in ("pending", "approved"):
        raise ValueError(f"Proposal is {proposal.status} and can no longer be rejected")
    proposal.status = "rejected"
    proposal.updated_at = utcnow()
    db.commit()
    return proposal


def apply_proposal(db: Session, proposal: ChangeProposal) -> ChangeProposal:
    if proposal.status != "approved":
        raise ValueError("Proposal must be approved before it can be applied")
    device = db.get(Device, proposal.device_id)
    if device is None:
        raise ValueError("Proposal device no longer exists")
    params = json.loads(proposal.params_json or "{}")
    try:
        connector = connector_for(credentials_from_device(device))
        if proposal.action_type == "script.run":
            message = connector.run_script(str(params.get("source") or ""))
        else:
            message = connector.apply_action(proposal.action_type, params)
    except MikrotikError as exc:
        proposal.status = "failed"
        proposal.error = exc.message
        proposal.updated_at = utcnow()
        db.commit()
        return proposal
    proposal.status = "applied"
    proposal.result = message
    proposal.error = ""
    proposal.applied_at = utcnow()
    proposal.updated_at = utcnow()
    db.commit()
    return proposal
