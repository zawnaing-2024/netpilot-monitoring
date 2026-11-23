"""Local RouterOS REST API mock used for development and smoke tests.

Run with:  .venv/bin/uvicorn scripts.mock_routeros:app --port 8099
Credentials: admin / mockpass
"""

import base64
import math
import time

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

app = FastAPI(title="Mock RouterOS REST API")

EXPECTED_AUTH = "Basic " + base64.b64encode(b"admin:mockpass").decode()

state = {
    "last_tick": time.time(),
    "calls": 0,
    "identity": "NP-MOCK-HQ-CORE",
    "interfaces": [
        {
            ".id": "*1",
            "name": "ether1",
            "type": "ether",
            "running": "true",
            "disabled": "false",
            "mac-address": "48:8F:5A:11:22:01",
            "comment": "Uplink ISP-A",
            "rx-byte": 10_000_000,
            "tx-byte": 8_000_000,
            "rx-error": 0,
            "tx-error": 0,
            "rx-drop": 0,
            "tx-drop": 0,
        },
        {
            ".id": "*2",
            "name": "ether2",
            "type": "ether",
            "running": "false",
            "disabled": "false",
            "mac-address": "48:8F:5A:11:22:02",
            "comment": "Branch switch",
            "rx-byte": 2_000_000,
            "tx-byte": 1_000_000,
            "rx-error": 0,
            "tx-error": 0,
            "rx-drop": 0,
            "tx-drop": 0,
        },
        {
            ".id": "*3",
            "name": "bridge1",
            "type": "bridge",
            "running": "true",
            "disabled": "false",
            "mac-address": "48:8F:5A:11:22:03",
            "comment": "LAN bridge",
            "rx-byte": 6_000_000,
            "tx-byte": 5_000_000,
            "rx-error": 0,
            "tx-error": 0,
            "rx-drop": 0,
            "tx-drop": 0,
        },
        {
            ".id": "*4",
            "name": "sfp-sfpplus1",
            "type": "ether",
            "running": "true",
            "disabled": "false",
            "mac-address": "48:8F:5A:11:22:04",
            "comment": "Fiber to DC",
            "rx-byte": 50_000_000,
            "tx-byte": 45_000_000,
            "rx-error": 0,
            "tx-error": 0,
            "rx-drop": 0,
            "tx-drop": 0,
        },
        {
            ".id": "*5",
            "name": "sfp-sfpplus2",
            "type": "ether",
            "running": "true",
            "disabled": "false",
            "mac-address": "48:8F:5A:11:22:05",
            "comment": "Fiber to branch B",
            "rx-byte": 8_000_000,
            "tx-byte": 7_500_000,
            "rx-error": 0,
            "tx-error": 0,
            "rx-drop": 0,
            "tx-drop": 0,
        },
        {
            ".id": "*6",
            "name": "vlan100",
            "type": "vlan",
            "running": "true",
            "disabled": "false",
            "mac-address": "48:8F:5A:11:22:06",
            "comment": "Customer VLAN 100",
            "rx-byte": 3_000_000,
            "tx-byte": 2_500_000,
            "rx-error": 0,
            "tx-error": 0,
            "rx-drop": 0,
            "tx-drop": 0,
        },
        {
            ".id": "*7",
            "name": "bond1",
            "type": "bond",
            "running": "true",
            "disabled": "false",
            "mac-address": "48:8F:5A:11:22:07",
            "comment": "LAG to core switch",
            "rx-byte": 12_000_000,
            "tx-byte": 11_000_000,
            "rx-error": 0,
            "tx-error": 0,
            "rx-drop": 0,
            "tx-drop": 0,
        },
    ],
    "dns_servers": "8.8.8.8,1.1.1.1",
    "nat_rules": [
        {
            ".id": "*A1",
            "chain": "srcnat",
            "action": "masquerade",
            "out-interface": "ether1",
            "comment": "Uplink ISP-A NAT",
            "disabled": "false",
            "dynamic": "false",
            "packets": 1842033,
            "bytes": 912004411,
        },
        {
            ".id": "*A2",
            "chain": "dstnat",
            "action": "dst-nat",
            "protocol": "tcp",
            "dst-address": "203.0.113.10",
            "dst-port": "443",
            "in-interface": "ether1",
            "to-addresses": "192.168.88.20",
            "to-ports": "443",
            "comment": "Publish web UI",
            "disabled": "false",
            "dynamic": "false",
            "packets": 45210,
            "bytes": 22400632,
        },
        {
            ".id": "*A3",
            "chain": "dstnat",
            "action": "dst-nat",
            "protocol": "udp",
            "dst-address": "203.0.113.10",
            "dst-port": "51820",
            "in-interface": "ether1",
            "to-addresses": "192.168.88.30",
            "to-ports": "51820",
            "comment": "WireGuard forward",
            "disabled": "false",
            "dynamic": "false",
            "packets": 90211,
            "bytes": 48700221,
        },
        {
            ".id": "*A4",
            "chain": "srcnat",
            "action": "src-nat",
            "protocol": "tcp",
            "src-address": "192.168.100.0/24",
            "dst-address": "10.10.10.0/30",
            "to-addresses": "192.168.88.2",
            "comment": "Customer VLAN SNAT",
            "disabled": "false",
            "dynamic": "false",
            "packets": 12004,
            "bytes": 8820121,
        },
        {
            ".id": "*A5",
            "chain": "dstnat",
            "action": "redirect",
            "protocol": "tcp",
            "dst-port": "80",
            "in-interface": "vlan100",
            "to-ports": "8080",
            "comment": "Legacy portal redirect",
            "disabled": "true",
            "dynamic": "false",
            "packets": 0,
            "bytes": 0,
        },
    ],
    "addresses": [
        {"address": "192.168.88.1/24", "network": "192.168.88.0", "interface": "bridge1"},
        {"address": "203.0.113.10/24", "network": "203.0.113.0", "interface": "ether1"},
        {"address": "192.168.100.1/24", "network": "192.168.100.0", "interface": "vlan100"},
        {"address": "10.10.10.1/30", "network": "10.10.10.0", "interface": "bond1"},
    ],
    "dhcp_leases": [
        {
            ".id": "*1",
            "address": "192.168.88.50",
            "mac-address": "08:00:27:AA:BB:CC",
            "host-name": "reception-laptop",
            "server": "dhcp1",
            "status": "bound",
            "dynamic": "true",
            "disabled": "false",
        },
        {
            ".id": "*2",
            "address": "192.168.88.51",
            "mac-address": "08:00:27:AA:BB:CD",
            "host-name": "office-printer",
            "server": "dhcp1",
            "status": "bound",
            "dynamic": "true",
            "disabled": "false",
        },
        {
            ".id": "*3",
            "address": "192.168.88.60",
            "mac-address": "08:00:27:AA:BB:CE",
            "host-name": "",
            "server": "dhcp1",
            "status": "waiting",
            "dynamic": "true",
            "disabled": "false",
        },
        {
            ".id": "*4",
            "address": "192.168.88.99",
            "mac-address": "08:00:27:AA:BB:CF",
            "host-name": "old-camera",
            "server": "dhcp1",
            "status": "bound",
            "dynamic": "false",
            "disabled": "true",
        },
        {
            ".id": "*5",
            "address": "192.168.100.20",
            "mac-address": "08:00:27:AA:BB:D0",
            "host-name": "customer-ap",
            "server": "dhcp-vlan100",
            "status": "bound",
            "dynamic": "true",
            "disabled": "false",
        },
        {
            ".id": "*6",
            "address": "10.10.10.2",
            "mac-address": "08:00:27:AA:BB:D1",
            "host-name": "core-switch",
            "server": "dhcp-bond1",
            "status": "bound",
            "dynamic": "false",
            "disabled": "false",
        },
    ],
    "arp": [
        {"address": "192.168.88.1", "mac-address": "48:8F:5A:11:22:03", "interface": "bridge1", "complete": "true", "dynamic": "false", "disabled": "false"},
        {"address": "192.168.88.50", "mac-address": "08:00:27:AA:BB:CC", "interface": "bridge1", "complete": "true", "dynamic": "true", "disabled": "false"},
        {"address": "192.168.88.51", "mac-address": "08:00:27:AA:BB:CD", "interface": "bridge1", "complete": "true", "dynamic": "true", "disabled": "false"},
        {"address": "192.168.88.70", "mac-address": "08:00:27:AA:BB:E0", "interface": "bridge1", "complete": "true", "dynamic": "true", "disabled": "false"},
        {"address": "192.168.88.71", "mac-address": "08:00:27:AA:BB:E1", "interface": "bridge1", "complete": "false", "dynamic": "true", "disabled": "false"},
        {"address": "192.168.100.1", "mac-address": "48:8F:5A:11:22:06", "interface": "vlan100", "complete": "true", "dynamic": "false", "disabled": "false"},
        {"address": "192.168.100.20", "mac-address": "08:00:27:AA:BB:D0", "interface": "vlan100", "complete": "true", "dynamic": "true", "disabled": "false"},
        {"address": "10.10.10.2", "mac-address": "08:00:27:AA:BB:D1", "interface": "bond1", "complete": "true", "dynamic": "false", "disabled": "false"},
    ],
    "dns_cache": [
        {".id": "*1", "data": "157.240.22.35", "name": "www.facebook.com", "static": "false", "ttl": "1d", "type": "A"},
        {".id": "*2", "data": "31.13.71.36", "name": "scontent.xx.fbcdn.net", "static": "false", "ttl": "1d", "type": "A"},
        {".id": "*3", "data": "142.250.187.206", "name": "rr4---sn-a5mekn6k.googlevideo.com", "static": "false", "ttl": "4h", "type": "A"},
        {".id": "*4", "data": "142.250.187.206", "name": "i.ytimg.com", "static": "false", "ttl": "1d", "type": "A"},
        {".id": "*5", "data": "23.45.6.7", "name": "v16-webapp.tiktokcdn.com", "static": "false", "ttl": "1h", "type": "A"},
        {".id": "*6", "data": "23.45.6.7", "name": "api.tiktokv.com", "static": "false", "ttl": "1h", "type": "A"},
        {".id": "*7", "data": "23.45.6.8", "name": "v16-webapp-prime.tiktok.com", "static": "false", "ttl": "1h", "type": "A"},
        {".id": "*8", "data": "140.82.112.3", "name": "github.com", "static": "false", "ttl": "1h", "type": "A"},
        {".id": "*9", "data": "1.1.1.1", "name": "one.one.one.one", "static": "false", "ttl": "1h", "type": "A"},
        {".id": "*10", "data": "a.iana-servers.net.", "name": "example.com", "static": "false", "ttl": "1d", "type": "NS"},
        {"name": "(unknown)", "type": "(unknown)", "ttl": "0s"},
    ],
    "routes": [
        {
            "dst-address": "0.0.0.0/0",
            "gateway": "203.0.113.1",
            "distance": "1",
            "active": "true",
            "static": "true",
            "dynamic": "false",
            "connect": "false",
            "disabled": "false",
            "pref-src": "",
            "routing-table": "main",
            "comment": "Default uplink ISP-A",
        },
        {
            "dst-address": "203.0.113.0/24",
            "gateway": "ether1",
            "distance": "0",
            "active": "true",
            "static": "false",
            "dynamic": "false",
            "connect": "true",
            "disabled": "false",
            "pref-src": "203.0.113.10",
            "routing-table": "main",
            "comment": "",
        },
        {
            "dst-address": "192.168.88.0/24",
            "gateway": "bridge1",
            "distance": "0",
            "active": "true",
            "static": "false",
            "dynamic": "false",
            "connect": "true",
            "disabled": "false",
            "pref-src": "192.168.88.1",
            "routing-table": "main",
            "comment": "",
        },
        {
            "dst-address": "192.168.100.0/24",
            "gateway": "vlan100",
            "distance": "0",
            "active": "true",
            "static": "false",
            "dynamic": "false",
            "connect": "true",
            "disabled": "false",
            "pref-src": "192.168.100.1",
            "routing-table": "main",
            "comment": "",
        },
        {
            "dst-address": "10.10.10.0/30",
            "gateway": "bond1",
            "distance": "0",
            "active": "true",
            "static": "false",
            "dynamic": "false",
            "connect": "true",
            "disabled": "false",
            "pref-src": "10.10.10.1",
            "routing-table": "main",
            "comment": "",
        },
        {
            "dst-address": "198.51.100.0/24",
            "gateway": "203.0.113.1",
            "distance": "10",
            "active": "false",
            "static": "true",
            "dynamic": "false",
            "connect": "false",
            "disabled": "false",
            "pref-src": "",
            "routing-table": "main",
            "comment": "Backup test prefix",
        },
        {
            "dst-address": "172.16.50.0/24",
            "gateway": "10.10.10.2",
            "distance": "5",
            "active": "true",
            "static": "false",
            "dynamic": "true",
            "connect": "false",
            "disabled": "false",
            "ospf": "true",
            "pref-src": "",
            "routing-table": "main",
            "comment": "OSPF learned",
        },
        {
            "dst-address": "198.18.0.0/15",
            "gateway": "203.0.113.1",
            "distance": "20",
            "active": "true",
            "static": "false",
            "dynamic": "true",
            "connect": "false",
            "disabled": "false",
            "bgp": "true",
            "pref-src": "",
            "routing-table": "main",
            "comment": "BGP learned",
        },
    ],
}

SFP_MONITOR = {
    "sfp-sfpplus1": {
        "sfp-module-present": "true",
        "sfp-type": "SFP-or-SFP+",
        "sfp-connector-type": "LC",
        "sfp-vendor-name": "OEM",
        "sfp-vendor-part-number": "SFP-GE-LH40-1550",
        "sfp-wavelength": "1550",
        "sfp-temperature": "31",
        "sfp-supply-voltage": "3.3",
        "sfp-rx-power": "-5.739",
        "sfp-tx-power": "-2.86",
        "sfp-rx-loss": "false",
        "sfp-tx-fault": "false",
        "status": "link-ok",
        "rate": "1Gbps",
    },
    "sfp-sfpplus2": {
        "sfp-module-present": "true",
        "sfp-type": "SFP-or-SFP+",
        "sfp-connector-type": "LC",
        "sfp-vendor-name": "OEM",
        "sfp-vendor-part-number": "SFP-GE-LH40-1310",
        "sfp-wavelength": "1310",
        "sfp-temperature": "34",
        "sfp-supply-voltage": "3.312",
        "sfp-rx-power": "-23.4",
        "sfp-tx-power": "-2.1",
        "sfp-rx-loss": "false",
        "sfp-tx-fault": "false",
        "status": "link-ok",
        "rate": "1Gbps",
    },
}


@app.middleware("http")
async def require_basic_auth(request: Request, call_next):
    if request.url.path.startswith("/rest"):
        if request.headers.get("authorization") != EXPECTED_AUTH:
            return JSONResponse({"error": 401, "message": "Unauthorized"}, status_code=401)
    return await call_next(request)


def _advance():
    now = time.time()
    elapsed = max(now - state["last_tick"], 0.1)
    state["last_tick"] = now
    state["calls"] += 1
    by_name = {row["name"]: row for row in state["interfaces"]}
    by_name["ether1"]["rx-byte"] += int(1_800_000 * elapsed)
    by_name["ether1"]["tx-byte"] += int(900_000 * elapsed)
    by_name["bridge1"]["rx-byte"] += int(400_000 * elapsed)
    by_name["bridge1"]["tx-byte"] += int(350_000 * elapsed)
    by_name["vlan100"]["rx-byte"] += int(250_000 * elapsed)
    by_name["vlan100"]["tx-byte"] += int(180_000 * elapsed)
    by_name["bond1"]["rx-byte"] += int(900_000 * elapsed)
    by_name["bond1"]["tx-byte"] += int(750_000 * elapsed)
    if by_name["ether2"]["running"] == "true":
        by_name["ether2"]["rx-byte"] += int(50_000 * elapsed)
    if by_name["sfp-sfpplus1"]["running"] == "true":
        by_name["sfp-sfpplus1"]["rx-byte"] += int(5_000_000 * elapsed)
        by_name["sfp-sfpplus1"]["tx-byte"] += int(4_500_000 * elapsed)
    if state["calls"] % 5 == 0:
        by_name["sfp-sfpplus1"]["rx-error"] += 2


@app.get("/rest/system/resource")
def system_resource():
    return {
        "uptime": "3d12:45:10",
        "cpu-load": "23",
        "free-memory": "268435456",
        "total-memory": "536870912",
        "version": "7.16.2 (stable)",
        "board-name": "CCR2004-1G-12S+2XS",
        "architecture-name": "arm64",
    }


@app.get("/rest/system/identity")
def system_identity():
    return {"name": state["identity"]}


@app.get("/rest/system/routerboard")
def system_routerboard():
    return {"model": "CCR2004-1G-12S+2XS", "serial-number": "HF908MOCK01", "current-firmware": "7.16.2"}


@app.get("/rest/system/health")
def system_health():
    return {"temperature": "41", "cpu-temperature": "43"}


@app.get("/rest/interface")
def interfaces():
    _advance()
    return state["interfaces"]


@app.post("/rest/interface/ethernet/monitor")
def ethernet_monitor(body: dict):
    names = [name for name in str(body.get("numbers", "")).split(",") if name]
    return [
        {"name": name, **SFP_MONITOR.get(name, {"sfp-module-present": "false", "status": "no-link", "rate": "1Gbps"})}
        for name in names
    ]


@app.patch("/rest/interface/{iface_id}")
def update_interface(iface_id: str, body: dict):
    for row in state["interfaces"]:
        if row[".id"] == iface_id:
            for key, value in body.items():
                row[key] = value
            return row
    return JSONResponse({"error": 404, "message": "no such item"}, status_code=404)


@app.get("/rest/log")
def logs():
    return [
        {"time": "nov/21 09:14:02", "topics": "interface,warning", "message": "ether2 link down"},
        {"time": "nov/21 09:14:31", "topics": "bridge,error", "message": "loop detected on bridge1"},
        {"time": "nov/21 09:16:11", "topics": "system,info", "message": "user admin logged in via web"},
        {"time": "nov/21 09:20:44", "topics": "interface,error", "message": "sfp-sfpplus1 excessive CRC errors"},
        {"time": "nov/21 09:25:02", "topics": "dhcp,info", "message": "dhcp1 assigned 192.168.88.50 to 08:00:27:aa:bb:cc"},
    ]


@app.get("/rest/ip/address")
def ip_addresses():
    return state["addresses"]


@app.post("/rest/ip/address")
def add_ip_address(body: dict):
    state["addresses"].append({"address": body.get("address"), "interface": body.get("interface")})
    return {}


@app.get("/rest/ip/dhcp-server/lease")
def dhcp_leases():
    return state["dhcp_leases"]


@app.get("/rest/ip/arp")
def arp_entries():
    return state["arp"]


@app.get("/rest/ip/dns")
def get_dns():
    return {"servers": state["dns_servers"]}


@app.post("/rest/ip/dns/set")
def set_dns(body: dict):
    state["dns_servers"] = body.get("servers", state["dns_servers"])
    return {}


@app.get("/rest/ip/route")
def routes():
    return state["routes"]


@app.get("/rest/ip/firewall/nat")
def nat_rules():
    _advance()
    for index, rule in enumerate(state["nat_rules"]):
        if rule["disabled"] == "true":
            continue
        rule["packets"] += 40 + index * 7
        rule["bytes"] += (4200 + index * 950) * 3
    return state["nat_rules"]


@app.post("/rest/ip/route")
def add_route(body: dict):
    state["routes"].append({"dst-address": body.get("dst-address"), "gateway": body.get("gateway")})
    return {}


@app.post("/rest/system/identity/set")
def set_identity(body: dict):
    state["identity"] = body.get("name", state["identity"])
    return {}


@app.get("/rest/system/script")
def list_scripts():
    return [
        {key: value for key, value in row.items() if key != "_source"}
        for row in MOCK_SCRIPTS.values()
    ]


@app.put("/rest/system/script")
def add_script(body: dict):
    name = str(body.get("name") or f"script-{len(MOCK_SCRIPTS) + 1}")
    script_id = f"*S{len(MOCK_SCRIPTS) + 1}"
    MOCK_SCRIPTS[script_id] = {
        ".id": script_id,
        "name": name,
        "policy": body.get("policy", ""),
        "_source": str(body.get("source") or ""),
    }
    return {key: value for key, value in MOCK_SCRIPTS[script_id].items() if key != "_source"}


@app.post("/rest/system/script/run")
def run_script(body: dict):
    script_id = str(body.get(".id") or body.get("number") or "")
    row = MOCK_SCRIPTS.get(script_id)
    if row is None:
        for candidate in MOCK_SCRIPTS.values():
            if candidate.get("name") == script_id:
                row = candidate
                break
    if row is None:
        return JSONResponse({"error": 400, "message": "Bad Request", "detail": "failure: no such item"}, status_code=400)
    MOCK_SCRIPT_RUNS.append(str(row.get("_source") or ""))
    return []


@app.delete("/rest/system/script/{script_id}")
def remove_script(script_id: str):
    MOCK_SCRIPTS.pop(script_id, None)
    return JSONResponse({}, status_code=204)


@app.post("/rest/ping")
def ping(body: dict):
    count = int(body.get("count", 4))
    rows = [
        {"seq": str(i), "host": body.get("address"), "size": "56", "ttl": "55", "time": f"{8 + i}ms"}
        for i in range(count)
    ]
    rows.append(
        {
            "section": "0",
            "sent": str(count),
            "received": str(count),
            "packet-loss": "0",
            "min-rtt": "8ms",
            "avg-rtt": "9ms",
            "max-rtt": "12ms",
        }
    )
    return rows


@app.post("/rest/tool/traceroute")
def traceroute(body: dict):
    return [
        {"address": "192.168.88.1", "loss": "0%", "sent": "3", "last": "1ms", "avg": "1ms"},
        {"address": "100.64.0.1", "loss": "0%", "sent": "3", "last": "5ms", "avg": "6ms"},
        {"address": "72.14.204.1", "loss": "0%", "sent": "3", "last": "12ms", "avg": "13ms"},
        {"address": body.get("address"), "loss": "0%", "sent": "3", "last": "18ms", "avg": "19ms"},
    ]


@app.get("/rest/ip/dns/cache/all")
def dns_cache():
    return state["dns_cache"]


TORCH_PROFILE = [
    # Facebook: matched by DNS name and by Meta address ranges.
    {"src": ("192.168.88.50", "51001"), "dst": ("157.240.22.35", "443"), "protocol": "tcp", "rx": 2_400_000, "tx": 620_000},
    {"src": ("192.168.100.20", "51002"), "dst": ("31.13.71.36", "443"), "protocol": "tcp", "rx": 900_000, "tx": 260_000},
    # YouTube / Google: googlevideo CDN hostname plus Google ranges.
    {"src": ("192.168.88.50", "51003"), "dst": ("142.250.187.206", "443"), "protocol": "tcp", "rx": 6_800_000, "tx": 1_150_000},
    {"src": ("192.168.88.77", "51004"), "dst": ("142.250.72.14", "443"), "protocol": "tcp", "rx": 1_900_000, "tx": 300_000},
    # TikTok: domain-based via the DNS cache entries, including the prime web app host.
    {"src": ("192.168.88.77", "51005"), "dst": ("23.45.6.7", "443"), "protocol": "tcp", "rx": 3_300_000, "tx": 700_000},
    {"src": ("192.168.88.77", "51009"), "dst": ("23.45.6.8", "443"), "protocol": "tcp", "rx": 1_300_000, "tx": 340_000},
    # Telegram: matched by its published address ranges and ASN.
    {"src": ("192.168.88.50", "51010"), "dst": ("149.154.170.146", "443"), "protocol": "tcp", "rx": 1_100_000, "tx": 280_000},
    # VPN: identified by the WireGuard port.
    {"src": ("192.168.100.20", "51006"), "dst": ("203.0.113.80", "51820"), "protocol": "udp", "rx": 1_500_000, "tx": 1_300_000},
    # VPN reply direction: the remote server is the source, the router's own IP is the destination.
    {"src": ("203.0.113.80", "51820"), "dst": ("203.0.113.10", "51820"), "protocol": "udp", "rx": 700_000, "tx": 600_000},
    # Other.
    {"src": ("192.168.88.50", "51007"), "dst": ("140.82.112.3", "443"), "protocol": "tcp", "rx": 450_000, "tx": 120_000},
    {"src": ("192.168.88.50", "51008"), "dst": ("1.1.1.1", "53"), "protocol": "udp", "rx": 40_000, "tx": 20_000},
]


@app.post("/rest/tool/torch")
def torch(body: dict):
    wave = 0.85 + 0.15 * math.sin(time.time() / 30)
    rows = []
    for entry in TORCH_PROFILE:
        src_host, src_port = entry["src"]
        dst_host, dst_port = entry["dst"]
        rows.append(
            {
                ".section": "0",
                "src-address": src_host,
                "src-port": "443 (https)" if src_port == 443 else str(src_port),
                "dst-address": dst_host,
                "dst-port": str(dst_port),
                "ip-protocol": entry["protocol"],
                # Torch rows are bits-per-second snapshots, one round per elapsed second.
                "rx": int(entry["rx"] * wave),
                "tx": int(entry["tx"] * wave),
            }
        )
    return rows


MOCK_FILES: dict[str, dict] = {}
MOCK_SCRIPTS: dict[str, dict] = {}
MOCK_SCRIPT_RUNS: list[str] = []


def _mock_config_export() -> str:
    lines = [
        "# jan/01/2026 00:00:00 by RouterOS 7.25.1",
        "# software id = MOCK-0000",
        "#",
        "/interface bridge",
        "add name=bridge1",
    ]
    for index in range(1500):
        lines.append(
            f"/interface ethernet\nset [ find default-name=ether{index % 8 + 1} ] comment=\"mock line {index}\""
        )
    return "\n".join(lines) + "\n"


@app.post("/rest/export")
def export_config(body: dict):
    name = str(body.get("file") or "export")
    if not name.endswith(".rsc"):
        name += ".rsc"
    content = _mock_config_export()
    MOCK_FILES[name] = {
        ".id": f"*F{len(MOCK_FILES) + 1}",
        "name": name,
        "size": str(len(content.encode("utf-8"))),
        "last-modified": "2026-01-01 00:00:00",
        "_content": content,
    }
    return [{}]


@app.get("/rest/file")
def file_list():
    return [
        {key: value for key, value in row.items() if key != "_content"}
        for row in MOCK_FILES.values()
    ]


@app.post("/rest/file/read")
def file_read(body: dict):
    name = str(body.get("file") or "")
    row = MOCK_FILES.get(name)
    if row is None:
        return JSONResponse(
            {"error": 400, "message": "Bad Request", "detail": "failure: no such file"},
            status_code=400,
        )
    content = row["_content"].encode("utf-8")
    chunk_size = int(body.get("chunk-size") or 32768)
    offset = int(body.get("offset") or 0)
    if offset > len(content):
        return JSONResponse(
            {"error": 400, "message": "Bad Request", "detail": "failure: chunk out of file bounds"},
            status_code=400,
        )
    return [{"data": content[offset : offset + chunk_size].decode("utf-8")}]


@app.delete("/rest/file/{filename}")
def file_remove(filename: str):
    MOCK_FILES.pop(filename, None)
    return JSONResponse({}, status_code=204)


@app.post("/rest/file/remove")
def file_remove_by_id(body: dict):
    file_id = body.get(".id")
    for name, row in list(MOCK_FILES.items()):
        if row.get(".id") == file_id:
            MOCK_FILES.pop(name, None)
    return [{}]
