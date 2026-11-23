import json
from collections import Counter, defaultdict
from datetime import timedelta

from sqlalchemy.orm import Session

from ..models import (
    Alert,
    Device,
    DeviceLog,
    Diagnosis,
    Incident,
    Interface,
    Site,
    utcnow,
)
from ..serializers import iso
from ..settings_service import AI_SETTINGS, get_setting, get_thresholds


def analyze(
    db: Session,
    question: str,
    scope_type: str,
    site_id: int | None,
    device_id: int | None,
    username: str,
) -> dict:
    now = utcnow()
    thresholds = get_thresholds(db)
    devices = _scope_devices(db, scope_type, site_id, device_id)
    device_ids = [d.id for d in devices]

    scope_site = db.get(Site, site_id) if site_id else None
    scope_device = db.get(Device, device_id) if device_id else None

    findings: list[dict] = []
    root_causes: list[dict] = []
    recommendations: list[dict] = []

    offline = [d for d in devices if d.status == "offline"]
    failing = [d for d in devices if d.consecutive_failures > 0]
    alerts = (
        db.query(Alert)
        .filter(Alert.device_id.in_(device_ids), Alert.status.in_(["open", "acknowledged"]))
        .order_by(Alert.last_seen_at.desc())
        .all()
        if device_ids
        else []
    )
    alerts_by_device: dict[int, list[Alert]] = defaultdict(list)
    for alert in alerts:
        if alert.device_id:
            alerts_by_device[alert.device_id].append(alert)

    logs = (
        db.query(DeviceLog)
        .filter(
            DeviceLog.device_id.in_(device_ids),
            DeviceLog.received_at >= now - timedelta(days=1),
            DeviceLog.severity.in_(["warning", "error"]),
        )
        .order_by(DeviceLog.received_at.desc())
        .limit(200)
        .all()
        if device_ids
        else []
    )
    logs_by_device: dict[int, list[DeviceLog]] = defaultdict(list)
    for entry in logs:
        logs_by_device[entry.device_id].append(entry)

    interfaces = (
        db.query(Interface).filter(Interface.device_id.in_(device_ids)).all() if device_ids else []
    )
    interfaces_by_device: dict[int, list[Interface]] = defaultdict(list)
    for iface in interfaces:
        interfaces_by_device[iface.device_id].append(iface)

    for device in offline:
        findings.append(
            {
                "severity": "critical",
                "title": f"{device.name} is offline",
                "detail": device.last_error or "The router is not responding to monitoring polls.",
                "device_id": device.id,
                "device_name": device.name,
                "site_name": device.site.name if device.site else None,
                "evidence": [
                    f"Last successful poll: {iso(device.last_seen_at) or 'never'}",
                    f"Consecutive failures: {device.consecutive_failures}",
                ],
                "recommendation": (
                    "Verify power and uplink status, confirm the router is reachable from the monitoring "
                    "server, then check the RouterOS API/REST service settings."
                ),
            }
        )

    for device in failing:
        if device.status == "online":
            findings.append(
                {
                    "severity": "warning",
                    "title": f"Intermittent polling failures on {device.name}",
                    "detail": device.last_error or "Recent polling attempts failed.",
                    "device_id": device.id,
                    "device_name": device.name,
                    "site_name": device.site.name if device.site else None,
                    "evidence": [f"Consecutive failures: {device.consecutive_failures}"],
                    "recommendation": "Monitor management-plane connectivity and check for packet loss to the router.",
                }
            )

    for device in devices:
        if device.status == "online" and device.cpu_load is not None:
            if device.cpu_load >= float(thresholds["cpu_warning"]):
                severity = "critical" if device.cpu_load >= float(thresholds["cpu_critical"]) else "warning"
                findings.append(
                    {
                        "severity": severity,
                        "title": f"High CPU on {device.name} ({device.cpu_load:.0f}%)",
                        "detail": "Sustained CPU pressure can slow routing, management access and VPN tunnels.",
                        "device_id": device.id,
                        "device_name": device.name,
                        "site_name": device.site.name if device.site else None,
                        "evidence": [f"CPU load {device.cpu_load:.0f}%"],
                        "recommendation": "Inspect /tool profile on the router and look for traffic storms, loops or heavy firewall rules.",
                    }
                )
        if device.status == "online" and device.memory_used_pct is not None:
            if device.memory_used_pct >= float(thresholds["memory_warning"]):
                severity = (
                    "critical"
                    if device.memory_used_pct >= float(thresholds["memory_critical"])
                    else "warning"
                )
                findings.append(
                    {
                        "severity": severity,
                        "title": f"High memory usage on {device.name} ({device.memory_used_pct:.0f}%)",
                        "detail": "Low free memory can cause connection-tracking failures and dropped sessions.",
                        "device_id": device.id,
                        "device_name": device.name,
                        "site_name": device.site.name if device.site else None,
                        "evidence": [f"Memory used {device.memory_used_pct:.0f}%"],
                        "recommendation": "Check connection tracking and active sessions, and consider a maintenance restart during a change window.",
                    }
                )

        for iface in interfaces_by_device.get(device.id, []):
            if iface.disabled:
                continue
            if not iface.running and device.status == "online":
                findings.append(
                    {
                        "severity": "warning",
                        "title": f"Interface {iface.name} is down on {device.name}",
                        "detail": f"Interface {iface.name} ({iface.iface_type}) is not running.",
                        "device_id": device.id,
                        "device_name": device.name,
                        "site_name": device.site.name if device.site else None,
                        "evidence": [f"MAC {iface.mac_address or 'n/a'}", f"Comment: {iface.comment or 'none'}"],
                        "recommendation": "Check cabling, SFP modules and the peer device, then verify link state from the router.",
                    }
                )
            errors = iface.rx_errors + iface.tx_errors
            drops = iface.rx_drops + iface.tx_drops
            if errors + drops > 0:
                findings.append(
                    {
                        "severity": "warning",
                        "title": f"Interface errors on {iface.name} ({device.name})",
                        "detail": f"{errors} errors and {drops} drops recorded on interface {iface.name}.",
                        "device_id": device.id,
                        "device_name": device.name,
                        "site_name": device.site.name if device.site else None,
                        "evidence": [f"rx errors {iface.rx_errors}, tx errors {iface.tx_errors}", f"rx drops {iface.rx_drops}, tx drops {iface.tx_drops}"],
                        "recommendation": "Inspect physical cabling/SFP, verify speed and duplex, and watch whether the counters keep increasing.",
                    }
                )

        device_logs = logs_by_device.get(device.id, [])
        if device_logs:
            keywords = Counter()
            for entry in device_logs:
                text = entry.message.lower()
                for keyword in ("link down", "link up", "loop detected", "authentication failed", "dhcp", "dns", "wireless"):
                    if keyword in text:
                        keywords[keyword] += 1
            findings.append(
                {
                    "severity": "warning" if any(e.severity == "warning" for e in device_logs) else "info",
                    "title": f"Recent warning/error logs on {device.name}",
                    "detail": f"{len(device_logs)} warning/error log entries in the last 24 hours.",
                    "device_id": device.id,
                    "device_name": device.name,
                    "site_name": device.site.name if device.site else None,
                    "evidence": [f"{entry.ts_raw}: {entry.message}" for entry in device_logs[:5]],
                    "recommendation": "Review the highlighted log entries and correlate them with alert timestamps.",
                    "keywords": dict(keywords),
                }
            )

    for alert in alerts:
        if alert.severity == "critical" and alert.rule != "device_unreachable":
            findings.append(
                {
                    "severity": "critical",
                    "title": alert.title,
                    "detail": alert.message,
                    "device_id": alert.device_id,
                    "device_name": alert.device.name if alert.device else None,
                    "site_name": alert.site.name if alert.site else None,
                    "evidence": [f"First seen {iso(alert.created_at)}", f"Last seen {iso(alert.last_seen_at)}"],
                    "recommendation": "Acknowledge the alert, then validate the affected subsystem on the router.",
                }
            )

    root_causes.extend(_derive_root_causes(devices, offline, interfaces_by_device, logs_by_device, thresholds))
    recommendations.extend(_derive_recommendations(findings))

    open_incidents = (
        db.query(Incident)
        .filter(Incident.device_id.in_(device_ids), Incident.status.in_(["open", "investigating"]))
        .count()
        if device_ids
        else 0
    )

    critical = any(f["severity"] == "critical" for f in findings)
    warning = any(f["severity"] == "warning" for f in findings)
    health = "critical" if critical else ("degraded" if warning else "healthy")

    summary = _build_summary(question, devices, offline, findings, health, scope_site, scope_device)

    ai_config = get_setting(db, "ai", AI_SETTINGS)
    result = {
        "generated_at": iso(now),
        "engine": "heuristic-v1",
        "question": question,
        "summary": summary,
        "health": health,
        "scope": {
            "type": scope_type,
            "site_id": site_id,
            "site_name": scope_site.name if scope_site else None,
            "device_id": device_id,
            "device_name": scope_device.name if scope_device else None,
            "devices": len(devices),
        },
        "stats": {
            "devices": len(devices),
            "online": sum(1 for d in devices if d.status == "online"),
            "offline": len(offline),
            "open_alerts": len(alerts),
            "critical_alerts": sum(1 for a in alerts if a.severity == "critical"),
            "open_incidents": open_incidents,
        },
        "findings": findings,
        "root_causes": root_causes,
        "recommendations": recommendations,
        "llm": {
            "enabled": bool(ai_config.get("enabled")),
            "provider": ai_config.get("provider", "none"),
            "note": (
                "Analysis produced by the built-in heuristic engine. Connect an LLM provider in Settings "
                "later to add natural-language reasoning on top of this evidence."
                if not ai_config.get("enabled")
                else "Heuristic engine with optional LLM provider configured."
            ),
        },
    }

    record = Diagnosis(
        question=question,
        scope_type=scope_type,
        site_id=site_id,
        device_id=device_id,
        result_json=json.dumps(result),
        created_by=username,
        created_at=now,
    )
    db.add(record)
    db.commit()
    result["id"] = record.id
    return result


def _scope_devices(db: Session, scope_type: str, site_id: int | None, device_id: int | None) -> list[Device]:
    query = db.query(Device)
    if scope_type == "device" and device_id:
        query = query.filter(Device.id == device_id)
    elif scope_type == "site" and site_id:
        query = query.filter(Device.site_id == site_id)
    return query.order_by(Device.name).all()


def _derive_root_causes(
    devices: list[Device],
    offline: list[Device],
    interfaces_by_device: dict[int, list[Interface]],
    logs_by_device: dict[int, list[DeviceLog]],
    thresholds: dict,
) -> list[dict]:
    causes: list[dict] = []

    offline_by_site: dict[int, list[Device]] = defaultdict(list)
    for device in offline:
        offline_by_site[device.site_id].append(device)
    for site_id, site_devices in offline_by_site.items():
        if len(site_devices) >= 2:
            site_name = site_devices[0].site.name if site_devices[0].site else f"site {site_id}"
            causes.append(
                {
                    "cause": f"Upstream or ISP outage affecting {site_name}",
                    "confidence": 0.85,
                    "reasoning": f"{len(site_devices)} routers at the same site are offline, which points to a shared uplink rather than individual device failures.",
                    "related_devices": [d.name for d in site_devices],
                }
            )
    if len(offline) == 1:
        causes.append(
            {
                "cause": "Device power, uplink or management-plane failure",
                "confidence": 0.8,
                "reasoning": f"{offline[0].name} is offline while other devices continue to respond.",
                "related_devices": [offline[0].name],
            }
        )

    flaky = [d for d in devices if d.consecutive_failures > 0 and d.status == "online"]
    if flaky:
        causes.append(
            {
                "cause": "Intermittent management connectivity or packet loss",
                "confidence": 0.6,
                "reasoning": f"{len(flaky)} device(s) recovered after failed polling attempts, suggesting unstable links or API timeouts.",
                "related_devices": [d.name for d in flaky],
            }
        )

    error_interfaces = []
    down_interfaces = []
    for device in devices:
        for iface in interfaces_by_device.get(device.id, []):
            if iface.disabled:
                continue
            if iface.rx_errors + iface.tx_errors + iface.rx_drops + iface.tx_drops > 0:
                error_interfaces.append((device, iface))
            if not iface.running:
                down_interfaces.append((device, iface))
    if error_interfaces:
        causes.append(
            {
                "cause": "Physical layer degradation (cabling, SFP or duplex mismatch)",
                "confidence": 0.75,
                "reasoning": "Interface error and drop counters are non-zero, which usually indicates a layer-1 problem.",
                "related_devices": sorted({device.name for device, _ in error_interfaces}),
            }
        )
    if down_interfaces:
        causes.append(
            {
                "cause": "Unplugged or failed link on one or more interfaces",
                "confidence": 0.7,
                "reasoning": "Enabled interfaces are not running; check patching and peer equipment.",
                "related_devices": sorted({device.name for device, _ in down_interfaces}),
            }
        )

    hot_cpu = [d for d in devices if d.cpu_load is not None and d.cpu_load >= float(thresholds["cpu_warning"])]
    if hot_cpu:
        loop_hint = any(
            "loop" in entry.message.lower() or "storm" in entry.message.lower()
            for device in hot_cpu
            for entry in logs_by_device.get(device.id, [])
        )
        causes.append(
            {
                "cause": (
                    "Layer-2 loop or broadcast storm"
                    if loop_hint
                    else "High traffic load or expensive configuration processing"
                ),
                "confidence": 0.8 if loop_hint else 0.6,
                "reasoning": (
                    "Logs mention loop/storm conditions alongside high CPU."
                    if loop_hint
                    else "CPU is above the configured warning threshold; identify top talkers and CPU-heavy rules."
                ),
                "related_devices": [d.name for d in hot_cpu],
            }
        )

    high_mem = [d for d in devices if d.memory_used_pct is not None and d.memory_used_pct >= float(thresholds["memory_warning"])]
    if high_mem:
        causes.append(
            {
                "cause": "Memory pressure from connection tracking or a long-running leak",
                "confidence": 0.7,
                "reasoning": "Free memory is low; large connection tables or routing churn commonly cause this on RouterOS.",
                "related_devices": [d.name for d in high_mem],
            }
        )

    sources = Counter()
    for entries in logs_by_device.values():
        for entry in entries:
            topics = entry.topic or "unknown"
            sources[topics] += 1
    if sources:
        top_topic, count = sources.most_common(1)[0]
        causes.append(
            {
                "cause": f"Repeated system events in '{top_topic}' log topic",
                "confidence": 0.55,
                "reasoning": f"{count} warning/error log entries were grouped under this topic in the last 24 hours.",
                "related_devices": [],
            }
        )

    if not causes:
        causes.append(
            {
                "cause": "No significant fault pattern detected",
                "confidence": 0.5,
                "reasoning": "Telemetry, interface state and recent logs do not show a clear anomaly right now.",
                "related_devices": [],
            }
        )

    causes.sort(key=lambda item: item["confidence"], reverse=True)
    return causes[:4]


def _derive_recommendations(findings: list[dict]) -> list[dict]:
    recommendations: list[dict] = []
    seen: set[str] = set()

    def add(title: str, detail: str, command: str | None = None):
        if title in seen:
            return
        seen.add(title)
        item = {"title": title, "detail": detail}
        if command:
            item["command"] = command
        recommendations.append(item)

    for finding in findings:
        if finding["severity"] == "critical":
            add(
                "Validate reachability from the monitoring host",
                f"Ping and trace from a device that is still online toward {finding.get('device_name') or 'the affected device'}.",
                "/ping <affected-ip> count=5",
            )
            add(
                "Check recent router logs",
                "Look for link flaps, power issues, watchdog restarts or authentication failures around the incident time.",
                "/log print where topics~\"error\"",
            )
        if "Interface" in finding["title"]:
            add(
                "Verify physical link and counters",
                "Check cabling/SFP and confirm error counters are not still increasing.",
                "/interface ethernet monitor [find name=<interface>] once",
            )
            add(
                "Confirm interface state",
                "Review the interface running/disabled flags and compare against the expected topology.",
                "/interface print detail",
            )
        if "CPU" in finding["title"]:
            add(
                "Profile router CPU usage",
                "Identify processes consuming CPU and look for traffic storms or inefficient firewall rules.",
                "/tool profile duration=5",
            )
            add(
                "Check for bridging loops",
                "Enable and review spanning-tree state on bridges carrying multiple uplinks.",
                "/interface bridge monitor [find]",
            )
        if "memory" in finding["title"].lower():
            add(
                "Inspect connection tracking",
                "Large connection tables can exhaust RAM; review counts and timeouts.",
                "/ip firewall connection print count-only",
            )

    if not recommendations:
        add(
            "Continue monitoring",
            "No immediate action is required. Keep polling enabled and review the dashboard for drift.",
        )
        add(
            "Run a periodic health check",
            "Schedule a weekly review of interface errors, CPU trends and configuration backups.",
        )

    return recommendations[:8]


def _build_summary(
    question: str,
    devices: list[Device],
    offline: list[Device],
    findings: list[dict],
    health: str,
    site: Site | None,
    device: Device | None,
) -> str:
    scope_label = (
        f"device {device.name}"
        if device
        else (f"site {site.name}" if site else "your network")
    )
    if not devices:
        return f"No devices are registered for {scope_label} yet. Add a MikroTik router to start collecting telemetry."

    if health == "healthy":
        prefix = f"Telemetry for {scope_label} looks healthy across {len(devices)} device(s)."
        if question.strip():
            prefix += " I did not find an open fault pattern in the current data."
        return prefix

    critical = sum(1 for f in findings if f["severity"] == "critical")
    warnings = sum(1 for f in findings if f["severity"] == "warning")
    parts = [f"I found {len(findings)} issue(s) across {scope_label}: {critical} critical and {warnings} warning."]
    if offline:
        parts.append(
            f"Offline device(s): {', '.join(d.name for d in offline)}. This is the most likely starting point."
        )
    parts.append("Review the ranked root causes and recommended checks below.")
    return " ".join(parts)
