"""End-to-end backend smoke test against a running NetPilot API and mock RouterOS."""

import os
import sys
from datetime import datetime, timedelta, timezone

import httpx

BASE = os.environ.get("NETPILOT_SMOKE_BASE", "http://127.0.0.1:8010/api")
MOCK_HOST = os.environ.get("NETPILOT_SMOKE_MOCK_HOST", "http://127.0.0.1:8099")


def fail(message: str):
    print(f"FAIL: {message}")
    sys.exit(1)


def main():
    client = httpx.Client(timeout=60, trust_env=False)
    health = client.get(f"{BASE}/health")
    if health.status_code != 200:
        fail(f"health check returned {health.status_code}")
    print("health OK")

    login = client.post(f"{BASE}/auth/login", data={"username": "admin", "password": "admin123"})
    if login.status_code != 200:
        fail(f"login failed: {login.status_code} {login.text}")
    token = login.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    print("login OK")

    sites = client.get(f"{BASE}/sites", headers=headers).json()
    site = next((s for s in sites if s["name"] == "Demo Lab"), None)
    if site is None:
        response = client.post(
            f"{BASE}/sites",
            headers=headers,
            json={"name": "Demo Lab", "code": "LAB", "location": "Yangon", "description": "Local mock RouterOS"},
        )
        if response.status_code != 201:
            fail(f"site create failed: {response.status_code} {response.text}")
        site = response.json()
    print(f"site OK (id={site['id']})")

    devices = client.get(f"{BASE}/devices", headers=headers).json()
    device = next((d for d in devices if d["host"] == MOCK_HOST), None)
    if device is None:
        response = client.post(
            f"{BASE}/devices",
            headers=headers,
            json={
                "name": "Mock HQ Core",
                "site_id": site["id"],
                "protocol": "rest",
                "host": MOCK_HOST,
                "port": 8099,
                "username": "admin",
                "password": "mockpass",
                "verify_tls": False,
                "poll_interval_seconds": 30,
            },
        )
        if response.status_code != 201:
            fail(f"device create failed: {response.status_code} {response.text}")
        device = response.json()
    print(f"device OK (id={device['id']})")

    test = client.post(
        f"{BASE}/devices/test",
        headers=headers,
        json={
            "protocol": "rest",
            "host": MOCK_HOST,
            "port": 8099,
            "username": "admin",
            "password": "mockpass",
            "verify_tls": False,
        },
    )
    print(f"test connection: {test.status_code} {test.json()}")
    if test.status_code != 200 or not test.json().get("ok"):
        fail("connection test failed")

    bad_test = client.post(
        f"{BASE}/devices/test",
        headers=headers,
        json={
            "protocol": "rest",
            "host": MOCK_HOST,
            "port": 8099,
            "username": "admin",
            "password": "wrongpass",
            "verify_tls": False,
        },
    )
    if bad_test.json().get("ok") is not False:
        fail("wrong credentials should fail")
    print("auth failure detection OK")

    poll = client.post(f"{BASE}/devices/{device['id']}/poll", headers=headers)
    if poll.status_code != 200 or not poll.json()["result"]["ok"]:
        fail(f"poll failed: {poll.status_code} {poll.text}")
    result = poll.json()["result"]
    print(f"poll OK: {result['interfaces']} interfaces, {result['new_logs']} new logs, alerts={result['alerts']}")

    detail = client.get(f"{BASE}/devices/{device['id']}", headers=headers).json()
    print(
        "device detail:",
        detail["identity"],
        detail["model"],
        detail["routeros_version"],
        f"cpu={detail['cpu_load']}",
        f"mem={detail['memory_used_pct']}",
        f"uptime={detail['uptime_seconds']}",
        f"interfaces={len(detail['interfaces'])}",
    )
    if detail["status"] != "online" or not detail["interfaces"]:
        fail("device did not come online with interfaces")
    if not detail.get("addresses"):
        fail("device detail is missing router IP addresses")
    print("router addresses:", [a["address"] for a in detail["addresses"]])

    routes = client.get(f"{BASE}/devices/{device['id']}/routes", params={"refresh": True}, headers=headers)
    if routes.status_code != 200 or not routes.json().get("routes"):
        fail(f"routing table failed: {routes.status_code} {routes.text}")
    first = routes.json()
    print("routing table:", first["count"], "routes")
    protocols = {route["dst_address"]: route.get("protocol") for route in first["routes"]}
    if protocols.get("172.16.50.0/24") != "ospf" or protocols.get("198.18.0.0/15") != "bgp":
        fail(f"route protocols were not classified: {protocols}")
    print("routing protocols: ospf/bgp classified")
    cached = client.get(f"{BASE}/devices/{device['id']}/routes", headers=headers).json()
    if not cached.get("cached") or cached.get("fetched_at") != first.get("fetched_at"):
        fail("routing table cache was not reused")
    print("routing table cache: hit")

    nat = client.get(f"{BASE}/devices/{device['id']}/nat", headers=headers)
    if nat.status_code != 200 or not nat.json().get("rules"):
        fail(f"NAT rules failed: {nat.status_code} {nat.text}")
    nat_body = nat.json()
    if nat_body["summary"]["total"] != len(nat_body["rules"]):
        fail(f"NAT summary does not match rules: {nat_body['summary']}")
    print(
        "NAT rules:",
        nat_body["summary"]["total"],
        "total",
        nat_body["summary"]["actions"],
    )

    overview = client.get(f"{BASE}/devices/network/overview", headers=headers)
    if overview.status_code != 200 or not overview.json().get("devices"):
        fail(f"network overview failed: {overview.status_code} {overview.text}")
    overview_body = overview.json()
    overview_entry = next(
        (item for item in overview_body["devices"] if item["device_id"] == device["id"]),
        None,
    )
    if overview_entry is None or not overview_entry["nat"]["total"] or not overview_entry["interfaces"]["total"]:
        fail(f"network overview entry incomplete: {overview_entry}")
    if not overview_entry["routes"].get("total"):
        fail(f"network overview route summary missing: {overview_entry['routes']}")
    print(
        "network overview:",
        f"nat={overview_body['totals']['nat_rules']}",
        f"routes={overview_body['totals']['routes']}",
        f"interfaces={overview_body['totals']['interfaces_up']}/{overview_body['totals']['interfaces']} up",
    )

    upstream = client.get(f"{BASE}/devices/{device['id']}/upstream", headers=headers)
    if upstream.status_code != 200:
        fail(f"upstream detection failed: {upstream.status_code} {upstream.text}")
    upstream_body = upstream.json()
    primary = upstream_body["detection"]["primary"]
    if not primary or primary["interface"] != "ether1":
        fail(f"upstream interface not detected: {upstream_body['detection']['candidates']}")
    print("upstream detection:", primary["interface"], f"confidence={primary['confidence']}", primary["reasons"])

    configured = client.put(
        f"{BASE}/devices/{device['id']}/upstream/config",
        headers=headers,
        json={
            "enabled": True,
            "dns_servers": "8.8.8.8, 1.1.1.1",
            "interval_seconds": 60,
            "loss_warning_pct": 20,
            "loss_critical_pct": 50,
            "latency_warning_ms": 150,
            "latency_critical_ms": 300,
            "upstream_interface": "",
            "target_override": "",
        },
    )
    if configured.status_code != 200:
        fail(f"upstream config failed: {configured.status_code} {configured.text}")
    config = configured.json()["config"]
    if not config["enabled"] or config["source"] != "auto" or "8.8.8.8" not in config["dns_servers"]:
        fail(f"upstream config not applied: {config}")
    print("upstream config OK:", config["dns_servers"], config["interval_seconds"], "s")

    checked = client.post(f"{BASE}/devices/{device['id']}/upstream/check", headers=headers)
    if checked.status_code != 200:
        fail(f"upstream check failed: {checked.status_code} {checked.text}")
    check_result = checked.json()["result"]
    if not check_result.get("ok") or len(check_result.get("targets", [])) < 2:
        fail(f"upstream probes did not run: {check_result}")
    print("upstream probes:", [(t["label"], t["target"]) for t in check_result["targets"]])

    upstream_after = client.get(f"{BASE}/devices/{device['id']}/upstream", headers=headers).json()
    if not upstream_after["targets"] or not upstream_after["series"]:
        fail("upstream history was not stored")
    if upstream_after["status"]["state"] not in {"ok", "warning", "critical"}:
        fail(f"unexpected upstream state: {upstream_after['status']}")
    print("upstream state:", upstream_after["status"])

    day_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    day_end = day_start + timedelta(days=1)
    daily = client.get(
        f"{BASE}/devices/{device['id']}/upstream/daily",
        params={"start": day_start.isoformat(), "end": day_end.isoformat()},
        headers=headers,
    )
    if daily.status_code != 200:
        fail(f"upstream daily failed: {daily.status_code} {daily.text}")
    daily_body = daily.json()
    totals = daily_body["totals"]
    if len(daily_body["buckets"]) != 24 or not totals["samples"]:
        fail(f"daily buckets/totals wrong: {daily_body}")
    if not totals["sent"] or not totals["received"]:
        fail(f"daily packet totals missing: {totals}")
    if totals["avg_rtt_ms"] is None or totals["peak_rtt_ms"] is None:
        fail(f"daily latency stats missing: {totals}")
    if totals["peak_rtt_ms"] < totals["avg_rtt_ms"]:
        fail(f"peak latency lower than average: {totals}")
    for target in daily_body["targets"]:
        target_buckets = target.get("buckets", [])
        if len(target_buckets) != 24:
            fail(f"daily target buckets wrong for {target['target']}: {len(target_buckets)}")
        if not any(bucket["samples"] for bucket in target_buckets):
            fail(f"daily target has no bucket samples: {target['target']}")
    print(
        "upstream daily:",
        f"sent={totals['sent']} received={totals['received']} loss={totals['loss_pct']}%",
        f"avg={totals['avg_rtt_ms']}ms peak={totals['peak_rtt_ms']}ms",
        f"targets={len(daily_body['targets'])}",
        f"target_buckets={sum(len(t['buckets']) for t in daily_body['targets'])}",
    )

    optics = client.get(
        f"{BASE}/devices/{device['id']}/optics/series",
        params={"interface": "sfp-sfpplus1", "start": day_start.isoformat(), "end": day_end.isoformat()},
        headers=headers,
    )
    if optics.status_code != 200 or not isinstance(optics.json(), list):
        fail(f"optics range query failed: {optics.status_code} {optics.text}")
    print(f"optics range: {len(optics.json())} points")

    fleet = client.get(
        f"{BASE}/devices/upstream/daily",
        params={"start": day_start.isoformat(), "end": day_end.isoformat()},
        headers=headers,
    )
    if fleet.status_code != 200:
        fail(f"fleet upstream daily failed: {fleet.status_code} {fleet.text}")
    fleet_body = fleet.json()
    fleet_devices = fleet_body.get("devices", [])
    if not fleet_devices:
        fail(f"fleet daily returned no devices: {fleet_body}")
    fleet_entry = next((item for item in fleet_devices if item["device_id"] == device["id"]), None)
    if fleet_entry is None or not fleet_entry["samples"] or len(fleet_entry["buckets"]) != 24:
        fail(f"fleet daily device stats wrong: {fleet_entry}")
    if fleet_body["totals"]["samples"] < fleet_entry["samples"]:
        fail("fleet totals are lower than a single device's totals")
    if fleet_entry["avg_rtt_ms"] is None or fleet_entry["peak_rtt_ms"] is None:
        fail(f"fleet daily latency stats missing: {fleet_entry}")
    if not fleet_entry.get("target_breakdown"):
        fail(f"fleet daily target breakdown missing: {fleet_entry}")
    for target in fleet_entry["target_breakdown"]:
        if len(target.get("buckets", [])) != 24 or not target.get("samples"):
            fail(f"fleet daily target buckets wrong for {target.get('target')}: {target}")
    scoped = client.get(
        f"{BASE}/devices/upstream/daily",
        params={"start": day_start.isoformat(), "end": day_end.isoformat(), "site_id": device["site_id"]},
        headers=headers,
    )
    if scoped.status_code != 200 or any(item["site_id"] != device["site_id"] for item in scoped.json()["devices"]):
        fail(f"fleet daily site filter failed: {scoped.status_code} {scoped.text}")
    print(
        "fleet upstream daily:",
        f"devices={len(fleet_devices)} reporting={sum(1 for item in fleet_devices if item['samples'])}",
        f"loss={fleet_body['totals']['loss_pct']}% avg={fleet_body['totals']['avg_rtt_ms']}ms",
        f"sited={len(scoped.json()['devices'])}",
    )

    feedback = client.post(
        f"{BASE}/devices/{device['id']}/upstream/feedback",
        headers=headers,
        json={"interface": "ether1", "is_upstream": True},
    )
    if feedback.status_code != 200 or feedback.json()["detection"]["model"]["feedback_count"] < 1:
        fail(f"upstream feedback failed: {feedback.status_code} {feedback.text}")
    print("upstream feedback recorded")

    metrics = client.get(f"{BASE}/devices/{device['id']}/metrics?hours=1", headers=headers).json()
    series = client.get(
        f"{BASE}/devices/{device['id']}/interfaces/series",
        params={"interface": "ether1", "hours": 1},
        headers=headers,
    ).json()
    logs = client.get(f"{BASE}/devices/{device['id']}/logs", headers=headers).json()
    print(f"metrics={len(metrics)} series={len(series['points'])} logs={len(logs)}")
    if not metrics or not series["points"] or not logs:
        fail("expected metrics, series and logs")

    dashboard = client.get(f"{BASE}/dashboard", headers=headers).json()
    print("dashboard stats:", dashboard["stats"])
    if dashboard["stats"]["devices_total"] < 1:
        fail("dashboard missing device")

    by_type = client.get(f"{BASE}/dashboard/traffic-by-type", params={"hours": 24}, headers=headers)
    if by_type.status_code != 200:
        fail(f"fleet traffic failed: {by_type.status_code} {by_type.text}")
    categories = {category["key"] for category in by_type.json()["categories"]}
    if not {"fiber", "rj45", "vlan", "bond"}.issubset(categories):
        fail(f"fleet traffic categories incomplete: {sorted(categories)}")

    alerts = client.get(f"{BASE}/alerts?status=open,acknowledged", headers=headers).json()
    print("alerts:", [(a["rule"], a["title"], a["severity"]) for a in alerts])
    rules = {a["rule"] for a in alerts}
    if "interface_down" not in rules:
        fail("expected interface_down alert for ether2")

    incidents = client.get(f"{BASE}/incidents", headers=headers).json()
    print("incidents:", [(i["title"], i["status"]) for i in incidents])

    analysis = client.post(
        f"{BASE}/troubleshoot/analyze",
        headers=headers,
        json={"question": "What is wrong with my network?", "scope_type": "network"},
    )
    if analysis.status_code != 200:
        fail(f"troubleshoot failed: {analysis.status_code} {analysis.text}")
    body = analysis.json()
    print("analysis health:", body["health"])
    print("summary:", body["summary"])
    print("root causes:", [(c["cause"], c["confidence"]) for c in body["root_causes"]])
    if body["health"] == "healthy" or not body["findings"]:
        fail("analysis should detect the mock issues")
    history = client.get(f"{BASE}/troubleshoot/history", headers=headers).json()
    if not history:
        fail("diagnosis history not stored")
    print(f"diagnosis history: {len(history)} entries")

    ping = client.post(
        f"{BASE}/automation/diagnostics/ping",
        headers=headers,
        json={
            "device_id": device["id"],
            "address": "8.8.8.8",
            "count": 4,
            "source_ip": detail["addresses"][0]["address"],
            "source_interface": "ether1",
        },
    )
    print("ping:", ping.status_code, ping.json().get("ok"), len(ping.json().get("result", {}).get("raw", [])))
    if ping.status_code != 200 or not ping.json().get("ok"):
        fail("ping diagnostic failed")

    trace = client.post(
        f"{BASE}/automation/diagnostics/traceroute",
        headers=headers,
        json={"device_id": device["id"], "address": "8.8.8.8", "source_interface": "ether1"},
    )
    print("traceroute:", trace.status_code, trace.json().get("ok"))
    if trace.status_code != 200 or not trace.json().get("ok"):
        fail("traceroute diagnostic failed")

    actions = client.get(f"{BASE}/automation/actions", headers=headers).json()
    print("automation actions:", [a["type"] for a in actions])

    proposal = client.post(
        f"{BASE}/automation/proposals",
        headers=headers,
        json={
            "device_id": device["id"],
            "action_type": "interface.set_comment",
            "params": {"interface": "ether2", "comment": "Branch switch - under investigation"},
        },
    )
    if proposal.status_code != 201:
        fail(f"proposal create failed: {proposal.status_code} {proposal.text}")
    proposal = proposal.json()
    print("proposal:", proposal["status"], proposal["commands"])

    apply_too_early = client.post(f"{BASE}/automation/proposals/{proposal['id']}/apply", headers=headers)
    if apply_too_early.status_code != 409:
        fail("apply without approval should be rejected")

    approved = client.post(f"{BASE}/automation/proposals/{proposal['id']}/approve", headers=headers)
    if approved.status_code != 200 or approved.json()["status"] != "approved":
        fail("approve failed")
    applied = client.post(f"{BASE}/automation/proposals/{proposal['id']}/apply", headers=headers)
    if applied.status_code != 200 or applied.json()["status"] != "applied":
        fail(f"apply failed: {applied.text}")
    print("applied:", applied.json()["result"])

    bad_proposal = client.post(
        f"{BASE}/automation/proposals",
        headers=headers,
        json={"device_id": device["id"], "action_type": "interface.set_comment", "params": {"interface": "ether2\nreboot", "comment": "x"}},
    )
    if bad_proposal.status_code != 422:
        fail("invalid interface name should be rejected")
    print("input validation OK")

    settings = client.get(f"{BASE}/settings", headers=headers).json()
    print("settings:", settings["thresholds"])
    updated = client.put(
        f"{BASE}/settings/thresholds",
        headers=headers,
        json={
            "cpu_warning": 80,
            "cpu_critical": 95,
            "memory_warning": 88,
            "memory_critical": 97,
            "alert_on_interface_down": True,
            "alert_on_interface_errors": True,
            "offline_after_failures": 2,
        },
    )
    if updated.status_code != 200:
        fail(f"threshold update failed: {updated.text}")
    print("thresholds updated")

    print("\nALL SMOKE TESTS PASSED")


if __name__ == "__main__":
    main()
