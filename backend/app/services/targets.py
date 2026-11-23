"""DNS target resolution for RouterOS diagnostic tools.

RouterOS rejects hostnames in ping/traceroute arguments over its REST API
(400 "invalid value for argument address") even when the router has DNS
configured, so names are resolved here and the tool runs against the IP.
"""

import ipaddress
import re
import socket

_HOSTNAME_RE = re.compile(
    r"^(?=.{1,253}\.?$)"
    r"([A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*"
    r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.?$"
)


def _ip_literal(value: str):
    candidate = value.split("%", 1)[0]
    try:
        return ipaddress.ip_address(candidate)
    except ValueError:
        return None


def resolve_target(address: str) -> tuple[str, str | None]:
    """Return (address_for_router, resolved_hostname_or_None)."""
    value = address.strip()
    if _ip_literal(value) is not None:
        return value, None
    if not _HOSTNAME_RE.match(value):
        raise ValueError("Enter an IP address or a valid DNS name.")
    host = value.rstrip(".")
    try:
        infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError) as exc:
        raise ValueError(
            f"Could not resolve '{host}' from the NetPilot server. Check the DNS name or use an IP address."
        ) from exc
    addresses: list[str] = []
    for family, _type, _proto, _canon, sockaddr in infos:
        if family not in (socket.AF_INET, socket.AF_INET6):
            continue
        address_value = sockaddr[0]
        if address_value not in addresses:
            addresses.append(address_value)
    if not addresses:
        raise ValueError(
            f"Could not resolve '{host}' from the NetPilot server. Check the DNS name or use an IP address."
        )
    ipv4 = [item for item in addresses if _ip_literal(item) is not None and _ip_literal(item).version == 4]
    return (ipv4[0] if ipv4 else addresses[0]), host
