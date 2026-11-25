import socket
import ssl
import time

from librouteros import connect as ros_connect
from librouteros.exceptions import ConnectionClosed, FatalError, LibRouterosError, TrapError

from .base import (
    TRACEROUTE_MAX_HOPS,
    Credentials,
    InterfaceSnapshot,
    IpUsageSnapshot,
    LogSnapshot,
    MikrotikError,
    RouteSnapshot,
    SystemSnapshot,
    api_port,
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
    severity_from_topics,
    to_bool,
    to_float,
    to_int,
    torch_snapshot_rows,
)


def _wrap_error(exc: Exception) -> MikrotikError:
    text = str(exc) or exc.__class__.__name__
    lowered = text.lower()
    auth_failed = any(word in lowered for word in ("password", "authentication", "login failure", "not allowed"))
    return MikrotikError(f"RouterOS API error: {text}", auth_failed=auth_failed)


class RouterOsApiConnector:
    def __init__(self, creds: Credentials):
        self.creds = creds
        self.port = api_port(creds.port)

    def _connect(self):
        kwargs = {"port": self.port, "timeout": self.creds.timeout}
        if self.port == 8729 or self.creds.port == 8729:
            context = ssl.create_default_context()
            if not self.creds.verify_tls:
                context.check_hostname = False
                context.verify_mode = ssl.CERT_NONE
            kwargs["ssl_wrapper"] = context
        try:
            return ros_connect(
                host=self.creds.host,
                username=self.creds.username,
                password=self.creds.password,
                **kwargs,
            )
        except (TrapError, FatalError, ConnectionClosed, LibRouterosError) as exc:
            raise _wrap_error(exc) from exc
        except (OSError, socket.timeout) as exc:
            raise MikrotikError(f"Cannot connect to {self.creds.host}:{self.port} ({exc})") from exc

    def _rows(self, api, *path: str) -> list[dict]:
        try:
            return [dict(row) for row in api.path(*path)]
        except (TrapError, LibRouterosError) as exc:
            raise _wrap_error(exc) from exc

    def test(self) -> dict:
        api = self._connect()
        try:
            resource = self._rows(api, "system", "resource")
            identity = self._rows(api, "system", "identity")
        finally:
            api.close()
        res = resource[0] if resource else {}
        return {
            "ok": True,
            "identity": (identity[0].get("name", "") if identity else ""),
            "version": res.get("version", ""),
            "board_name": res.get("board-name", ""),
            "latency_ms": None,
            "base_url": f"{self.creds.host}:{self.port}",
        }

    def collect(self) -> SystemSnapshot:
        snapshot = SystemSnapshot()
        api = self._connect()
        try:
            resource = self._safe_rows(api, "system", "resource")
            identity = self._safe_rows(api, "system", "identity")
            routerboard = self._safe_rows(api, "system", "routerboard")
            health = self._safe_rows(api, "system", "health")
            interfaces = self._safe_rows(api, "interface")
            logs = self._safe_rows(api, "log")
            addresses = self._try_rows(api, "ip", "address")
            nat_rules = self._try_rows(api, "ip", "firewall", "nat")
            optical = self._monitor_ethernet(api, interfaces)
        finally:
            api.close()

        res = resource[0] if resource else {}
        snapshot.routeros_version = str(res.get("version", ""))
        snapshot.board_name = str(res.get("board-name", ""))
        snapshot.cpu_load = to_float(res.get("cpu-load"))
        snapshot.total_memory = to_int(res.get("total-memory"), 0) or None
        snapshot.free_memory = to_int(res.get("free-memory"), 0) or None
        if snapshot.total_memory and snapshot.free_memory is not None:
            used = max(snapshot.total_memory - snapshot.free_memory, 0)
            snapshot.memory_used_pct = round(used / snapshot.total_memory * 100, 1)
        snapshot.uptime_seconds = parse_uptime(res.get("uptime"))
        snapshot.identity = str(identity[0].get("name", "")) if identity else ""

        rb = routerboard[0] if routerboard else {}
        snapshot.model = str(rb.get("model", "") or snapshot.board_name)
        snapshot.serial_number = str(rb.get("serial-number", ""))

        merged_health: dict = {}
        for row in health:
            merged_health.update(row)
        temp = to_float(merged_health.get("temperature"))
        if temp is None:
            temp = to_float(merged_health.get("cpu-temperature"))
        snapshot.temperature = temp

        for row in interfaces:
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

        for row in logs[-120:]:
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

    def _monitor_ethernet(self, api, interfaces) -> list[dict]:
        names = [
            str(row.get("name", ""))
            for row in interfaces or []
            if str(row.get("type", "")) == "ether" and row.get("name")
        ]
        rows: list[dict] = []
        for start in range(0, len(names), 12):
            try:
                rows.extend(
                    dict(row)
                    for row in api(
                        "/interface/ethernet/monitor",
                        numbers=",".join(names[start : start + 12]),
                        once="true",
                    )
                )
            except (TrapError, LibRouterosError):
                continue
        return rows

    def _safe_rows(self, api, *path: str) -> list[dict]:
        try:
            return self._rows(api, *path)
        except MikrotikError:
            return []

    def _try_rows(self, api, *path: str) -> list[dict] | None:
        try:
            return self._rows(api, *path)
        except MikrotikError:
            return None

    def ip_usage(self) -> IpUsageSnapshot:
        api = self._connect()
        try:
            leases = self._try_rows(api, "ip", "dhcp-server", "lease")
            arp = self._try_rows(api, "ip", "arp")
        finally:
            api.close()
        return IpUsageSnapshot(
            leases=parse_dhcp_leases(leases) if leases is not None else None,
            arp=parse_arp_entries(arp) if arp is not None else None,
        )

    def ping(self, address: str, count: int = 4, source_ip: str | None = None, source_interface: str | None = None) -> dict:
        params = {"address": address, "count": count}
        if source_ip:
            params["src-address"] = source_ip
        if source_interface:
            params["interface"] = source_interface
        api = self._connect()
        try:
            rows = [dict(row) for row in api("/ping", **params)]
        except (TrapError, LibRouterosError) as exc:
            raise _wrap_error(exc) from exc
        finally:
            api.close()
        summary: dict = {}
        results = []
        for row in rows:
            if "sent" in row or "packet-loss" in row:
                summary.update(row)
            else:
                results.append(row)
        return {"rows": results, "summary": summary, "raw": rows}

    def traceroute(self, address: str, source_ip: str | None = None, source_interface: str | None = None) -> dict:
        params = {"address": address, "count": 1, "max-hops": TRACEROUTE_MAX_HOPS}
        if source_ip:
            params["src-address"] = source_ip
        if source_interface:
            params["interface"] = source_interface
        api = self._connect()
        try:
            rows = [dict(row) for row in api("/tool/traceroute", **params)]
        except (TrapError, LibRouterosError) as exc:
            raise _wrap_error(exc) from exc
        finally:
            api.close()
        return normalize_traceroute(rows, address)

    def routing_table(self) -> list[RouteSnapshot]:
        api = self._connect()
        try:
            rows = self._rows(api, "ip", "route")
            routes = parse_routes(rows)
            if needs_route_protocols(routes):
                metadata = self._try_rows(api, "routing", "route")
                if metadata:
                    augment_route_protocols(routes, metadata)
        finally:
            api.close()
        return routes

    def dns_cache(self) -> list[dict]:
        api = self._connect()
        try:
            return self._rows(api, "ip", "dns", "cache", "all")
        finally:
            api.close()

    def neighbors(self) -> list:
        api = self._connect()
        try:
            rows = self._try_rows(api, "ip", "neighbor")
        finally:
            api.close()
        return parse_neighbors(rows)

    def torch(self, interface: str, duration_seconds: int = 5) -> list[dict]:
        api = self._connect()
        try:
            rows = [dict(row) for row in api("/tool/torch", interface=interface, duration=f"{duration_seconds}s")]
        except (TrapError, LibRouterosError) as exc:
            raise _wrap_error(exc) from exc
        finally:
            api.close()
        return torch_snapshot_rows(rows)

    def apply_action(self, action_type: str, params: dict) -> str:
        api = self._connect()
        try:
            if action_type == "interface.set_disabled":
                iface = self._find_interface(api, params["interface"])
                self._call(api, "/interface/set", {".id": iface.get(".id"), "disabled": "yes" if params["disabled"] else "no"})
                return f"Interface {params['interface']} disabled={params['disabled']} set via RouterOS API."
            if action_type == "interface.set_comment":
                iface = self._find_interface(api, params["interface"])
                self._call(api, "/interface/set", {".id": iface.get(".id"), "comment": params["comment"]})
                return f"Comment updated on {params['interface']} via RouterOS API."
            if action_type == "ip_address.add":
                self._call(api, "/ip/address/add", {"address": params["address"], "interface": params["interface"]})
                return f"IP address {params['address']} added to {params['interface']} via RouterOS API."
            if action_type == "dns.set":
                self._call(api, "/ip/dns/set", {"servers": ",".join(params["servers"])})
                return "DNS servers updated via RouterOS API."
            if action_type == "static_route.add":
                self._call(api, "/ip/route/add", {"dst-address": params["dst_address"], "gateway": params["gateway"]})
                return f"Static route {params['dst_address']} via {params['gateway']} added via RouterOS API."
            if action_type == "system.identity.set":
                self._call(api, "/system/identity/set", {"name": params["name"]})
                return f"System identity changed to {params['name']} via RouterOS API."
        except (TrapError, LibRouterosError) as exc:
            raise _wrap_error(exc) from exc
        finally:
            api.close()
        raise MikrotikError(f"Unsupported action: {action_type}")

    def run_script(self, source: str) -> str:
        name = f"netpilot-{time.time_ns()}"
        script_id = ""
        api = self._connect()
        try:
            rows = [dict(row) for row in api("/system/script/add", name=name, source=source, policy="read,write,policy,test")]
            if rows:
                script_id = str(rows[0].get(".id") or "")
            if not script_id:
                for row in self._rows(api, "system", "script"):
                    if row.get("name") == name:
                        script_id = str(row.get(".id") or "")
                        break
            self._call(api, "/system/script/run", {"number": script_id or name})
        except (TrapError, LibRouterosError) as exc:
            raise _wrap_error(exc) from exc
        finally:
            if script_id:
                try:
                    self._call(api, "/system/script/remove", {".id": script_id})
                except (TrapError, LibRouterosError):
                    pass
            api.close()
        count = len([line for line in source.splitlines() if line.strip()])
        return f"Ran {count} command line(s) through a temporary RouterOS script."

    @staticmethod
    def _call(api, command: str, kwargs: dict):
        list(api(command, **kwargs))

    def _find_interface(self, api, name: str) -> dict:
        for row in self._rows(api, "interface"):
            if row.get("name") == name:
                return row
        raise MikrotikError(f"Interface '{name}' was not found on the router")
