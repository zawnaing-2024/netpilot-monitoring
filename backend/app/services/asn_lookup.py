"""AS number and organization lookup for public traceroute hops.

Queries Team Cymru's public whois service (whois.cymru.com:43) in bulk per
traceroute run and caches results in memory. Private, CGNAT, loopback,
link-local and documentation ranges are skipped. Any network failure just
leaves hops unenriched; traceroute results are never blocked or altered.

Set NETPILOT_ASN_LOOKUP=off to disable outbound lookups entirely.
"""

import ipaddress
import os
import socket
import threading
import time

CYMRU_HOST = "whois.cymru.com"
CYMRU_PORT = 43
SOCKET_TIMEOUT = 5.0
POSITIVE_TTL = 24 * 3600
NEGATIVE_TTL = 10 * 60
MAX_BATCH = 50
MAX_CACHE = 4096

_cache: dict[str, tuple[float, float, dict | None]] = {}
_cache_lock = threading.Lock()


def asn_lookup_enabled() -> bool:
    return os.environ.get("NETPILOT_ASN_LOOKUP", "on").strip().lower() not in {"off", "0", "false", "no"}


def is_public_ip(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address.strip())
    except ValueError:
        return False
    return ip.is_global and not ip.is_multicast


def _cache_get(ip: str) -> tuple[bool, dict | None]:
    with _cache_lock:
        entry = _cache.get(ip)
    if entry is None:
        return False, None
    stored_at, ttl, value = entry
    if time.time() - stored_at > ttl:
        return False, None
    return True, value


def _cache_put(ip: str, value: dict | None) -> None:
    with _cache_lock:
        if len(_cache) >= MAX_CACHE:
            _cache.clear()
        _cache[ip] = (time.time(), POSITIVE_TTL if value else NEGATIVE_TTL, value)


def _parse_line(line: str) -> tuple[str, dict | None] | None:
    """Parse one Cymru record: 'AS | IP | BGP Prefix | CC | Registry | Allocated | AS Name'."""
    parts = [part.strip() for part in line.split("|")]
    if len(parts) < 7:
        return None
    asn, ip, name = parts[0], parts[1], parts[6]
    if not ip or asn == "AS":
        return None
    if not asn or asn == "NA" or not name or name == "NA":
        return (ip, None)
    org = name.split(" - ", 1)[1] if " - " in name else name
    return (ip, {"asn": f"AS{asn}", "org": org})


def _query(ips: list[str]) -> dict[str, dict | None] | None:
    """Bulk lookup; returns None when the service is unreachable (nothing cached)."""
    payload = " -v " + "\n".join(ips) + "\n"
    try:
        with socket.create_connection((CYMRU_HOST, CYMRU_PORT), timeout=SOCKET_TIMEOUT) as sock:
            sock.settimeout(SOCKET_TIMEOUT)
            sock.sendall(payload.encode())
            chunks: list[bytes] = []
            while True:
                chunk = sock.recv(4096)
                if not chunk:
                    break
                chunks.append(chunk)
    except OSError:
        return None
    results: dict[str, dict | None] = {}
    for line in b"".join(chunks).decode(errors="replace").splitlines():
        parsed = _parse_line(line.strip())
        if parsed is not None:
            results[parsed[0]] = parsed[1]
    return results


def _apply(row: dict, value: dict | None) -> None:
    if value:
        row["asn"] = value["asn"]
        row["org"] = value["org"]


def lookup_asns(ips: list[str]) -> dict[str, dict | None]:
    """Cached bulk ASN lookup for public IPs; returns {} when lookups are disabled or fail."""
    if not asn_lookup_enabled():
        return {}
    results: dict[str, dict | None] = {}
    pending: list[str] = []
    for ip in ips:
        host = str(ip or "").strip()
        if not is_public_ip(host):
            continue
        found, cached = _cache_get(host)
        if found:
            results[host] = cached
        elif host not in pending:
            pending.append(host)
    for start in range(0, len(pending), MAX_BATCH):
        batch = pending[start : start + MAX_BATCH]
        looked_up = _query(batch)
        if looked_up is None:
            break
        for ip, value in looked_up.items():
            _cache_put(ip, value)
            results[ip] = value
    return results


def enrich_traceroute(result: dict) -> dict:
    """Add `asn` and `org` keys to public hop rows, in place."""
    if not asn_lookup_enabled():
        return result
    rows = result.get("rows") or []
    pending: list[str] = []
    for row in rows:
        host = str(row.get("host", "")).strip()
        if not is_public_ip(host):
            continue
        found, cached = _cache_get(host)
        if found:
            _apply(row, cached)
        elif host not in pending:
            pending.append(host)

    for start in range(0, len(pending), MAX_BATCH):
        batch = pending[start : start + MAX_BATCH]
        looked_up = _query(batch)
        if looked_up is None:
            break
        for ip in batch:
            _cache_put(ip, looked_up.get(ip))
        for row in rows:
            host = str(row.get("host", "")).strip()
            if host in looked_up:
                _apply(row, looked_up[host])
    return result
