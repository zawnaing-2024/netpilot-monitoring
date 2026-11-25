import json as jsonlib
import logging
import time
from typing import Any

import httpx

from .base import (
    TRACEROUTE_MAX_HOPS,
    Credentials,
    InterfaceSnapshot,
    IpUsageSnapshot,
    LogSnapshot,
    MikrotikError,
    RouteSnapshot,
    SystemSnapshot,
    apply_sfp_metrics,
    augment_route_protocols,
    needs_route_protocols,
    normalize_traceroute,
    parse_addresses,
    parse_arp_entries,
    parse_dhcp_leases,
    parse_nat_rules,
    parse_neighbors,
    parse_routes,
    parse_uptime,
    rest_base_url,
    severity_from_topics,
    to_bool,
    to_float,
    to_int,
    torch_snapshot_rows,
)


class RouterOsRestConnector:
    def __init__(self, creds: Credentials):
        self.creds = creds
        self.base_url = rest_base_url(creds.host, creds.port)

    def _client(self, timeout: httpx.Timeout | None = None) -> httpx.Client:
        return httpx.Client(
            base_url=self.base_url,
            auth=(self.creds.username, self.creds.password),
            verify=self.creds.verify_tls,
            timeout=timeout or httpx.Timeout(self.creds.timeout, connect=min(6.0, self.creds.timeout)),
            trust_env=False,
        )

    def _send(self, client: httpx.Client, method: str, path: str, json: Any = None) -> httpx.Response:
        try:
            response = client.request(method, path, json=json)
        except httpx.ConnectError as exc:
            raise MikrotikError(f"Cannot connect to {self.base_url}: {exc}") from exc
        except httpx.TimeoutException as exc:
            raise MikrotikError(f"Connection to {self.base_url} timed out") from exc
        except httpx.HTTPError as exc:
            raise MikrotikError(f"HTTP error talking to {self.base_url}: {exc}") from exc

        if response.status_code in (401, 403):
            raise MikrotikError(
                "Authentication failed. Check the username, password and that the REST API service "
                "is enabled on the router.",
                auth_failed=True,
            )
        if response.status_code >= 400:
            detail = ""
            try:
                body = response.json()
                if isinstance(body, dict):
                    detail = body.get("message") or body.get("detail") or ""
            except ValueError:
                detail = response.text[:200]
            raise MikrotikError(f"RouterOS REST error {response.status_code}: {detail or response.reason_phrase}")
        return response

    def _request(self, client: httpx.Client, method: str, path: str, json: Any = None):
        response = self._send(client, method, path, json=json)
        if not response.content:
            return None
        try:
            try:
                return response.json()
            except UnicodeDecodeError:
                # Some RouterOS file listings contain names that are not valid UTF-8.
                return jsonlib.loads(response.content.decode("utf-8", errors="replace"))
        except ValueError as exc:
            logging.getLogger(__name__).warning(
                "Non-JSON REST response for %s %s (status %s, content-type %s, bytes %s): %s",
                method,
                path,
                response.status_code,
                response.headers.get("content-type"),
                len(response.content),
                exc,
            )
            raise MikrotikError("RouterOS returned a response that is not valid JSON") from exc

    def export_config(self, filename: str, timeout: httpx.Timeout | None = None) -> None:
        # /export may answer with plain text instead of JSON while still writing the file.
        with self._client(timeout) as client:
            self._send(client, "POST", "/rest/export", json={"file": filename, "compact": ""})

    def _get(self, client: httpx.Client, path: str):
        return self._request(client, "GET", f"/rest{path}")

    def test(self) -> dict:
        started = time.perf_counter()
        with self._client() as client:
            resource = self._get(client, "/system/resource")
            identity = self._get(client, "/system/identity")
        if isinstance(resource, list):
            resource = resource[0] if resource else {}
        identity_name = identity.get("name", "") if isinstance(identity, dict) else ""
        return {
            "ok": True,
            "identity": identity_name,
            "version": (resource or {}).get("version", ""),
            "board_name": (resource or {}).get("board-name", ""),
            "latency_ms": round((time.perf_counter() - started) * 1000),
            "base_url": self.base_url,
        }

    def collect(self) -> SystemSnapshot:
        snapshot = SystemSnapshot()
        with self._client() as client:
            resource = self._safe_get(client, "/system/resource")
            identity = self._safe_get(client, "/system/identity")
            routerboard = self._safe_get(client, "/system/routerboard")
            health = self._safe_get(client, "/system/health")
            interfaces = self._safe_get(client, "/interface")
            logs = self._safe_get(client, "/log")
            addresses = self._safe_get(client, "/ip/address")
            nat_rules = self._safe_get(client, "/ip/firewall/nat")
            optical = self._monitor_ethernet(client, interfaces)

        if isinstance(resource, list):
            resource = resource[0] if resource else {}
        resource = resource or {}

        snapshot.routeros_version = str(resource.get("version", ""))
        snapshot.board_name = str(resource.get("board-name", ""))
        snapshot.cpu_load = to_float(resource.get("cpu-load"))
        snapshot.total_memory = to_int(resource.get("total-memory"), 0) or None
        snapshot.free_memory = to_int(resource.get("free-memory"), 0) or None
        if snapshot.total_memory and snapshot.free_memory is not None:
            used = max(snapshot.total_memory - snapshot.free_memory, 0)
            snapshot.memory_used_pct = round(used / snapshot.total_memory * 100, 1)
        snapshot.uptime_seconds = parse_uptime(resource.get("uptime"))

        if isinstance(identity, list):
            identity = identity[0] if identity else {}
        snapshot.identity = str((identity or {}).get("name", ""))

        if isinstance(routerboard, list):
            routerboard = routerboard[0] if routerboard else {}
        routerboard = routerboard or {}
        snapshot.model = str(routerboard.get("model", "") or snapshot.board_name)
        snapshot.serial_number = str(routerboard.get("serial-number", ""))

        health = self._normalize_health(health)
        temp = to_float(health.get("temperature"), None)
        if temp is None:
            temp = to_float(health.get("cpu-temperature"), None)
        snapshot.temperature = temp

        for row in interfaces or []:
            if not isinstance(row, dict):
                continue
            snapshot.interfaces.append(
                InterfaceSnapshot(
                    routeros_id=str(row.get(".id", "")),
                    name=str(row.get("name", "")),
                    iface_type=str(row.get("type", "")),
                    mac_address=str(row.get("mac-address", "")),
                    comment=str(row.get("comment", "")),
                    running=to_bool(row.get("running", False)),
                    disabled=to_bool(row.get("disabled", False)),
                    rx_bytes=to_int(row.get("rx-byte")),
                    tx_bytes=to_int(row.get("tx-byte")),
                    rx_errors=to_int(row.get("rx-error")),
                    tx_errors=to_int(row.get("tx-error")),
                    rx_drops=to_int(row.get("rx-drop")),
                    tx_drops=to_int(row.get("tx-drop")),
                )
            )

        for row in (logs or [])[-120:]:
            if not isinstance(row, dict):
                continue
            topic = str(row.get("topics", "") or "")
            message = str(row.get("message", "") or "")
            snapshot.logs.append(
                LogSnapshot(
                    ts_raw=str(row.get("time", "") or ""),
                    topic=topic,
                    message=message,
                    severity=severity_from_topics(topic, message),
                )
            )

        apply_sfp_metrics(snapshot.interfaces, optical)
        if addresses is not None:
            snapshot.addresses = parse_addresses(addresses)
        if nat_rules is not None:
            snapshot.nat_rules = parse_nat_rules(nat_rules)
        return snapshot

    def _monitor_ethernet(self, client: httpx.Client, interfaces):
        names = [
            str(row.get("name", ""))
            for row in interfaces or []
            if isinstance(row, dict) and str(row.get("type", "")) == "ether" and row.get("name")
        ]
        rows: list = []
        for start in range(0, len(names), 12):
            try:
                chunk = self._request(
                    client,
                    "POST",
                    "/rest/interface/ethernet/monitor",
                    {"numbers": ",".join(names[start : start + 12]), "once": "true"},
                )
            except MikrotikError:
                continue
            if isinstance(chunk, list):
                rows.extend(chunk)
            elif isinstance(chunk, dict):
                rows.append(chunk)
        return rows

    def _safe_get(self, client: httpx.Client, path: str):
        try:
            return self._get(client, path)
        except MikrotikError:
            return None

    @staticmethod
    def _normalize_health(health) -> dict:
        if isinstance(health, list):
            merged: dict = {}
            for row in health:
                if isinstance(row, dict):
                    merged.update(row)
            return merged
        return health if isinstance(health, dict) else {}

    def ping(self, address: str, count: int = 4, source_ip: str | None = None, source_interface: str | None = None) -> dict:
        payload = {"address": address, "count": str(count)}
        if source_ip:
            payload["src-address"] = source_ip
        if source_interface:
            payload["interface"] = source_interface
        with self._client() as client:
            rows = self._request(client, "POST", "/rest/ping", payload) or []
        return self._normalize_tool_output(rows)

    def traceroute(self, address: str, source_ip: str | None = None, source_interface: str | None = None) -> dict:
        # RouterOS REST only replies when the traceroute finishes, so bound it to one probe
        # per hop and a hop limit; otherwise the HTTP call can block for minutes.
        payload = {"address": address, "count": "1", "max-hops": str(TRACEROUTE_MAX_HOPS)}
        if source_ip:
            payload["src-address"] = source_ip
        if source_interface:
            payload["interface"] = source_interface
        with self._client() as client:
            rows = self._request(client, "POST", "/rest/tool/traceroute", payload) or []
        return normalize_traceroute(rows, address)

    def routing_table(self) -> list[RouteSnapshot]:
        with self._client() as client:
            rows = self._get(client, "/ip/route") or []
            routes = parse_routes(rows)
            if needs_route_protocols(routes):
                metadata = self._safe_get(client, "/routing/route")
                if isinstance(metadata, list):
                    augment_route_protocols(routes, metadata)
        return routes

    def dns_cache(self) -> list[dict]:
        with self._client() as client:
            rows = self._get(client, "/ip/dns/cache/all")
        return [row for row in rows or [] if isinstance(row, dict)]

    def ip_usage(self) -> IpUsageSnapshot:
        with self._client() as client:
            leases = self._safe_get(client, "/ip/dhcp-server/lease")
            arp = self._safe_get(client, "/ip/arp")
        return IpUsageSnapshot(
            leases=parse_dhcp_leases(leases) if leases is not None else None,
            arp=parse_arp_entries(arp) if arp is not None else None,
        )

    def neighbors(self) -> list:
        with self._client() as client:
            rows = self._safe_get(client, "/ip/neighbor")
        return parse_neighbors(rows)

    def torch(self, interface: str, duration_seconds: int = 5) -> list[dict]:
        payload = {"interface": interface, "duration": f"{duration_seconds}s"}
        # Torch holds the request open for the whole capture window and routers on
        # slow or lossy management links need a wider margin than normal calls.
        timeout = httpx.Timeout(max(self.creds.timeout, 20.0), connect=8.0)
        with self._client(timeout) as client:
            rows = self._request(client, "POST", "/rest/tool/torch", payload) or []
        if isinstance(rows, dict):
            rows = [rows]
        return torch_snapshot_rows(rows)

    @staticmethod
    def _normalize_tool_output(rows) -> dict:
        if isinstance(rows, dict):
            rows = [rows]
        results = []
        summary: dict = {}
        for row in rows or []:
            if not isinstance(row, dict):
                continue
            if "sent" in row or "packet-loss" in row:
                summary.update(row)
            else:
                results.append(row)
        return {"rows": results, "summary": summary, "raw": rows}

    def apply_action(self, action_type: str, params: dict) -> str:
        with self._client() as client:
            if action_type == "interface.set_disabled":
                iface_id = self._find_interface_id(client, params["interface"])
                self._request(
                    client,
                    "PATCH",
                    f"/rest/interface/{iface_id}",
                    {"disabled": "true" if params["disabled"] else "false"},
                )
                return f"Interface {params['interface']} disabled={params['disabled']} set via REST API."
            if action_type == "interface.set_comment":
                iface_id = self._find_interface_id(client, params["interface"])
                self._request(client, "PATCH", f"/rest/interface/{iface_id}", {"comment": params["comment"]})
                return f"Comment updated on {params['interface']} via REST API."
            if action_type == "ip_address.add":
                self._request(
                    client,
                    "PUT",
                    "/rest/ip/address",
                    {"address": params["address"], "interface": params["interface"]},
                )
                return f"IP address {params['address']} added to {params['interface']} via REST API."
            if action_type == "dns.set":
                self._request(client, "POST", "/rest/ip/dns/set", {"servers": ",".join(params["servers"])})
                return "DNS servers updated via REST API."
            if action_type == "static_route.add":
                self._request(
                    client,
                    "PUT",
                    "/rest/ip/route",
                    {"dst-address": params["dst_address"], "gateway": params["gateway"]},
                )
                return f"Static route {params['dst_address']} via {params['gateway']} added via REST API."
            if action_type == "system.identity.set":
                self._request(client, "POST", "/rest/system/identity/set", {"name": params["name"]})
                return f"System identity changed to {params['name']} via REST API."
        raise MikrotikError(f"Unsupported action: {action_type}")

    def run_script(self, source: str) -> str:
        name = f"netpilot-{time.time_ns()}"
        script_id = ""
        with self._client(httpx.Timeout(90.0, connect=10.0)) as client:
            try:
                self._send(
                    client,
                    "PUT",
                    "/rest/system/script",
                    {"name": name, "source": source, "policy": "read,write,policy,test"},
                )
                rows = self._get(client, "/system/script") or []
                for row in rows:
                    if isinstance(row, dict) and row.get("name") == name:
                        script_id = str(row.get(".id") or "")
                        break
                self._send(client, "POST", "/rest/system/script/run", {".id": script_id or name})
            finally:
                try:
                    self._request(client, "DELETE", f"/rest/system/script/{script_id or name}")
                except MikrotikError:
                    pass
        count = len([line for line in source.splitlines() if line.strip()])
        return f"Ran {count} command line(s) through a temporary RouterOS script."

    def _find_interface_id(self, client: httpx.Client, name: str) -> str:
        rows = self._get(client, "/interface") or []
        for row in rows:
            if isinstance(row, dict) and row.get("name") == name:
                iface_id = row.get(".id")
                if iface_id:
                    return str(iface_id)
        raise MikrotikError(f"Interface '{name}' was not found on the router")
