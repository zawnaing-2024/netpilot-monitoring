"""Probe upstream links from the router itself and track loss/latency history."""

import math
import re
from dataclasses import dataclass
from datetime import datetime, timedelta
from ipaddress import ip_address

from sqlalchemy import case, func
from sqlalchemy.orm import Session, joinedload

from ..models import (
    Alert,
    Device,
    Interface,
    InterfaceMetric,
    UpstreamLinkConfig,
    UpstreamMonitorConfig,
    UpstreamProbe,
    utcnow,
)
from ..serializers import iso
from ..settings_service import get_thresholds
from .alerts import raise_alert, resolve_by_fingerprint
from .collector import connector_for_credentials, credentials_from_device
from .mikrotik.base import MikrotikError
from .notifications import queue_alert_events
from .upstream import detect

PING_COUNT = 5
HISTORY_HOURS = 6
HISTORY_MAX_DAYS = 31
KEEP_DAYS = 30
DAY_BUCKET_SECONDS = 3600
SLA_FAST_WINDOW = timedelta(hours=24)
SLA_SLOW_WINDOW = timedelta(days=7)

DEFAULT_CONFIG = {
    "enabled": False,
    "dns_servers": "",
    "interval_seconds": 60,
    "loss_warning_pct": 20.0,
    "loss_critical_pct": 50.0,
    "latency_warning_ms": 150.0,
    "latency_critical_ms": 300.0,
    "upstream_interface": "",
    "target_override": "",
    "sla_availability_pct": 99.5,
    "capacity_mbps": 0.0,
}

_STATUS_RANK = {"ok": 1, "warning": 2, "critical": 3, "error": 3}
_MULTI_LINK_CONFIDENCE = 0.9
_LOOPBACK_NAMES = {"lo", "loopback"}


@dataclass(frozen=True)
class MonitorTarget:
    target: str
    kind: str
    label: str
    interface: str = ""


def get_config(db: Session, device_id: int) -> UpstreamMonitorConfig | None:
    return db.get(UpstreamMonitorConfig, device_id)


def config_values(row: UpstreamMonitorConfig | None) -> dict:
    if row is None:
        return dict(DEFAULT_CONFIG)
    return {
        "enabled": bool(row.enabled),
        "dns_servers": row.dns_servers or "",
        "interval_seconds": row.interval_seconds,
        "loss_warning_pct": row.loss_warning_pct,
        "loss_critical_pct": row.loss_critical_pct,
        "latency_warning_ms": row.latency_warning_ms,
        "latency_critical_ms": row.latency_critical_ms,
        "upstream_interface": row.upstream_interface or "",
        "target_override": row.target_override or "",
        "sla_availability_pct": (
            row.sla_availability_pct if row.sla_availability_pct is not None else 99.5
        ),
        "capacity_mbps": float(row.capacity_mbps or 0),
    }


def parse_dns_servers(value: str) -> list[str]:
    servers: list[str] = []
    for token in re.split(r"[\s,;]+", value or ""):
        token = token.strip()
        if not token:
            continue
        try:
            address = str(ip_address(token))
        except ValueError:
            continue
        if address not in servers:
            servers.append(address)
    return servers


def save_config(db: Session, device: Device, values: dict) -> UpstreamMonitorConfig:
    row = get_config(db, device.id)
    if row is None:
        row = UpstreamMonitorConfig(device_id=device.id)
        db.add(row)
    row.enabled = bool(values.get("enabled", False))
    row.dns_servers = ", ".join(parse_dns_servers(values.get("dns_servers", "")))
    row.interval_seconds = int(values.get("interval_seconds", 60))
    row.loss_warning_pct = float(values.get("loss_warning_pct", 20.0))
    row.loss_critical_pct = float(values.get("loss_critical_pct", 50.0))
    row.latency_warning_ms = float(values.get("latency_warning_ms", 150.0))
    row.latency_critical_ms = float(values.get("latency_critical_ms", 300.0))
    row.upstream_interface = str(values.get("upstream_interface") or "").strip()
    row.target_override = str(values.get("target_override") or "").strip()
    row.sla_availability_pct = float(values.get("sla_availability_pct") or 99.5)
    row.capacity_mbps = float(values.get("capacity_mbps") or 0)
    row.updated_at = utcnow()
    db.commit()
    db.refresh(row)
    return row


def resolve_targets(detection: dict, config: dict) -> tuple[str, list[MonitorTarget]]:
    primary = detection.get("primary") or {}
    interface = (config.get("upstream_interface") or "").strip() or primary.get("interface", "")
    targets: list[MonitorTarget] = []
    seen: set[str] = set()

    p2p_target = (config.get("target_override") or "").strip() or (primary.get("p2p_ip") or "")
    if p2p_target:
        kind = "custom" if (config.get("target_override") or "").strip() else "p2p"
        targets.append(
            MonitorTarget(
                target=p2p_target,
                kind=kind,
                label="Manual target" if kind == "custom" else "P2P / gateway",
                interface=interface,
            )
        )
        seen.add(p2p_target)

    for index, server in enumerate(parse_dns_servers(config.get("dns_servers", "")), start=1):
        if server in seen:
            continue
        targets.append(
            MonitorTarget(
                target=server,
                kind="dns",
                label=f"DNS {index}",
                interface=interface,
            )
        )
        seen.add(server)
    return interface, targets


def _is_loopback(iface: Interface) -> bool:
    name = (iface.name or "").strip().lower()
    iface_type = (iface.iface_type or "").strip().lower()
    return name in _LOOPBACK_NAMES or iface_type in ("loopback", "loopback-interface")


def link_entries(
    db: Session, device: Device, detection: dict, config: dict
) -> list[dict]:
    """Every WAN link worth watching: the primary plus other default-route interfaces."""
    candidates = detection.get("candidates") or []
    by_name = {item["interface"]: item for item in candidates}
    primary = (config.get("upstream_interface") or "").strip() or (
        (detection.get("primary") or {}).get("interface") or ""
    )
    interfaces = {
        row.name: row
        for row in db.query(Interface).filter(Interface.device_id == device.id).all()
    }
    rows = {
        row.interface: row
        for row in db.query(UpstreamLinkConfig)
        .filter(UpstreamLinkConfig.device_id == device.id)
        .all()
    }

    ordered: list[str] = []

    def add(name: str) -> None:
        name = (name or "").strip()
        if not name or name in ordered:
            return
        iface = interfaces.get(name)
        if iface is None or _is_loopback(iface):
            return
        ordered.append(name)

    add(primary)
    for candidate in candidates:
        features = candidate.get("features") or {}
        if features.get("default_route") and float(candidate.get("confidence") or 0) >= _MULTI_LINK_CONFIDENCE:
            add(candidate["interface"])
    for name in rows:
        add(name)

    entries = []
    for name in ordered:
        row = rows.get(name)
        candidate = by_name.get(name) or {}
        is_primary = name == primary
        if row is not None:
            purchased = float(row.purchased_mbps or 0)
            monitored = bool(row.monitored)
        else:
            purchased = float(config.get("capacity_mbps") or 0) if is_primary else 0.0
            monitored = True
        entries.append(
            {
                "interface": name,
                "role": "primary" if is_primary else "secondary",
                "monitored": monitored,
                "purchased_mbps": purchased,
                "addresses": list(candidate.get("addresses") or []),
                "gateway": candidate.get("gateway") or "",
                "p2p_ip": candidate.get("p2p_ip") or "",
                "confidence": candidate.get("confidence"),
            }
        )
    return entries


def save_links(db: Session, device: Device, links: list[dict]) -> None:
    existing = {
        row.interface: row
        for row in db.query(UpstreamLinkConfig)
        .filter(UpstreamLinkConfig.device_id == device.id)
        .all()
    }
    for item in links:
        name = str(item.get("interface") or "").strip()
        if not name:
            continue
        if not interface_exists(db, device.id, name):
            raise ValueError(f"Interface {name} was not found on this device")
        row = existing.get(name)
        if row is None:
            row = UpstreamLinkConfig(device_id=device.id, interface=name)
            db.add(row)
        row.purchased_mbps = float(item.get("purchased_mbps") or 0)
        row.monitored = bool(item.get("monitored", True))
        row.updated_at = utcnow()
    db.commit()


def _float_value(value) -> float | None:
    text = str(value).strip() if value is not None else ""
    match = re.search(r"-?\d+(?:\.\d+)?", text.replace(",", "."))
    if not match:
        return None
    try:
        return float(match.group(0))
    except ValueError:
        return None


def _int_value(value) -> int | None:
    number = _float_value(value)
    return int(number) if number is not None else None


def _probe_measurements(result: dict) -> tuple[int, int, float | None, float | None, float | None, float | None]:
    summary = result.get("summary") if isinstance(result, dict) else None
    summary = summary if isinstance(summary, dict) else {}
    sent = _int_value(summary.get("sent"))
    received = _int_value(summary.get("received"))
    loss = _float_value(summary.get("packet-loss"))
    rtt = _float_value(summary.get("avg-rtt"))
    rtt_min = _float_value(summary.get("min-rtt"))
    rtt_max = _float_value(summary.get("max-rtt"))

    rows = result.get("rows") if isinstance(result, dict) else None
    if rows is None and isinstance(result, dict):
        rows = result.get("raw")
    if isinstance(rows, list) and rows:
        probe_rows = [
            row
            for row in rows
            if isinstance(row, dict) and ("time" in row or "status" in row)
        ]
        if sent is None:
            sent = len(probe_rows) or len(rows)
        if received is None:
            received = sum(
                1
                for row in probe_rows
                if row.get("time") and "timeout" not in str(row.get("status", "")).lower()
            )
        if rtt is None or rtt_min is None or rtt_max is None:
            times = [value for value in (_float_value(row.get("time")) for row in probe_rows) if value is not None]
            if times:
                if rtt is None:
                    rtt = round(sum(times) / len(times), 2)
                if rtt_min is None:
                    rtt_min = min(times)
                if rtt_max is None:
                    rtt_max = max(times)
    if sent is None:
        sent = PING_COUNT
    if received is None:
        received = 0
    if loss is None and sent:
        loss = round(max(0.0, (sent - received) / sent * 100), 1)
    return sent, received, loss, rtt, rtt_min, rtt_max


def probe_status(config: dict, loss_pct: float | None, avg_rtt_ms: float | None, error: str) -> str:
    if error:
        return "error"
    critical = False
    warning = False
    if loss_pct is not None:
        critical = critical or loss_pct >= float(config.get("loss_critical_pct", 50.0))
        warning = warning or loss_pct >= float(config.get("loss_warning_pct", 20.0))
    if avg_rtt_ms is not None:
        critical = critical or avg_rtt_ms >= float(config.get("latency_critical_ms", 300.0))
        warning = warning or avg_rtt_ms >= float(config.get("latency_warning_ms", 150.0))
    if critical:
        return "critical"
    if warning:
        return "warning"
    return "ok"


def _probe_target(device: Device, target: MonitorTarget) -> dict:
    creds = credentials_from_device(device)
    creds.timeout = 15.0
    try:
        result = connector_for_credentials(creds).ping(
            target.target,
            count=PING_COUNT,
            source_interface=target.interface or None,
        )
    except MikrotikError as exc:
        return {
            "sent": 0,
            "received": 0,
            "loss_pct": None,
            "avg_rtt_ms": None,
            "min_rtt_ms": None,
            "max_rtt_ms": None,
            "error": exc.message,
        }
    except Exception as exc:  # keep the monitor alive on unexpected connector errors
        return {
            "sent": 0,
            "received": 0,
            "loss_pct": None,
            "avg_rtt_ms": None,
            "min_rtt_ms": None,
            "max_rtt_ms": None,
            "error": f"Ping failed: {type(exc).__name__}",
        }
    sent, received, loss, rtt, rtt_min, rtt_max = _probe_measurements(result)
    if loss is None and rtt is None:
        return {
            "sent": sent,
            "received": received,
            "loss_pct": None,
            "avg_rtt_ms": None,
            "min_rtt_ms": rtt_min,
            "max_rtt_ms": rtt_max,
            "error": "RouterOS returned no usable ping summary",
        }
    return {
        "sent": sent,
        "received": received,
        "loss_pct": round(loss, 1) if loss is not None else None,
        "avg_rtt_ms": round(rtt, 2) if rtt is not None else None,
        "min_rtt_ms": round(rtt_min, 2) if rtt_min is not None else None,
        "max_rtt_ms": round(rtt_max, 2) if rtt_max is not None else None,
        "error": "",
    }


def _apply_probe_alert(
    db: Session,
    device: Device,
    target: MonitorTarget,
    status: str,
    loss_pct: float | None,
    rtt_ms: float | None,
    error: str,
    config: dict,
    now,
):
    fingerprint_subject = target.target
    if status == "ok":
        return resolve_by_fingerprint(db, f"{device.id}:upstream_degraded:{fingerprint_subject}", now)
    severity = "critical" if status == "critical" else "warning"
    if error:
        detail = f"Probe to {target.target} ({target.label}) failed: {error}"
    else:
        loss_text = f"{loss_pct:.1f}%" if loss_pct is not None else "unknown"
        rtt_text = f"{rtt_ms:.1f} ms" if rtt_ms is not None else "unknown"
        detail = (
            f"Probe to {target.target} ({target.label}) via {target.interface or 'auto route'} "
            f"reports {loss_text} packet loss and {rtt_text} average RTT "
            f"(thresholds {config.get('loss_warning_pct'):.0f}% loss / "
            f"{config.get('latency_warning_ms'):.0f} ms)."
        )
    value = loss_pct if loss_pct is not None else rtt_ms
    threshold = (
        float(config.get("loss_warning_pct", 20.0))
        if loss_pct is not None
        else float(config.get("latency_warning_ms", 150.0))
    )
    return raise_alert(
        db,
        device,
        rule="upstream_degraded",
        severity=severity,
        title=f"Upstream {target.target} degraded on {device.name}",
        message=detail,
        subject=fingerprint_subject,
        value=value,
        threshold=threshold,
        now=now,
    )


def check_device(
    db: Session,
    device: Device,
    config_row: UpstreamMonitorConfig | None = None,
    *,
    refresh_detection: bool = False,
) -> dict:
    config = config_values(config_row or get_config(db, device.id))
    detection = detect(db, device, refresh=refresh_detection)
    interface, targets = resolve_targets(detection, config)
    if not config["enabled"]:
        now = utcnow()
        resolved = _resolve_stale_link_alerts(db, device, set(), now)
        db.commit()
        if resolved:
            queue_alert_events([], resolved)
        return {"ok": True, "skipped": "disabled", "targets": [], "alerts": {"created": [], "resolved": resolved}}
    if not targets:
        return {"ok": True, "skipped": "no_targets", "targets": [], "alerts": {"created": [], "resolved": []}}

    now = utcnow()
    # Run every ping before opening a write transaction; holding SQLite's
    # write lock across router round trips blocks API writes for seconds.
    measured_targets: list[tuple[MonitorTarget, str, dict]] = []
    for target in targets:
        measured = _probe_target(device, target)
        status = probe_status(config, measured["loss_pct"], measured["avg_rtt_ms"], measured["error"])
        measured_targets.append((target, status, measured))

    probes = []
    created = []
    resolved = []
    for target, status, measured in measured_targets:
        probe = UpstreamProbe(
            device_id=device.id,
            ts=now,
            target=target.target,
            target_kind=target.kind,
            label=target.label,
            interface=target.interface,
            status=status,
            sent=measured["sent"],
            received=measured["received"],
            loss_pct=measured["loss_pct"],
            avg_rtt_ms=measured["avg_rtt_ms"],
            min_rtt_ms=measured["min_rtt_ms"],
            max_rtt_ms=measured["max_rtt_ms"],
            error=measured["error"],
        )
        db.add(probe)
        db.flush()
        alert = _apply_probe_alert(
            db,
            device,
            target,
            status,
            measured["loss_pct"],
            measured["avg_rtt_ms"],
            measured["error"],
            config,
            now,
        )
        if alert is not None:
            parts = alert.fingerprint.split(":", 2)
            summary = {
                "id": alert.id,
                "title": alert.title,
                "severity": alert.severity,
                "rule": alert.rule,
                "subject": parts[2] if len(parts) > 2 else "",
            }
            if alert.status == "resolved":
                resolved.append(summary)
            else:
                created.append(summary)
        probes.append(
            {
                "target": target.target,
                "kind": target.kind,
                "label": target.label,
                "status": status,
                "sent": measured["sent"],
                "received": measured["received"],
                "loss_pct": measured["loss_pct"],
                "avg_rtt_ms": measured["avg_rtt_ms"],
                "min_rtt_ms": measured["min_rtt_ms"],
                "max_rtt_ms": measured["max_rtt_ms"],
                "error": measured["error"],
            }
        )

    entries = link_entries(db, device, detection, config)
    monitored = [entry for entry in entries if entry["monitored"]]
    keep = {entry["interface"] for entry in monitored}
    link_events: list[tuple[str, object]] = []
    for entry in monitored:
        link_events.extend(
            _apply_link_utilization(
                db,
                device,
                entry["interface"],
                now,
                purchased_mbps=entry["purchased_mbps"],
            )
        )
    stale_resolved = _resolve_stale_link_alerts(db, device, keep, now)
    db.commit()

    for kind, alert in link_events:
        (created if kind == "created" else resolved).append(_alert_summary(alert))
    resolved.extend(stale_resolved)

    if created or resolved:
        queue_alert_events(created, resolved)
    return {
        "ok": True,
        "interface": interface,
        "links": [entry["interface"] for entry in monitored],
        "targets": probes,
        "alerts": {"created": created, "resolved": resolved},
        "checked_at": iso(now),
    }


def _probe_dict(row: UpstreamProbe | None) -> dict | None:
    if row is None:
        return None
    return {
        "ts": iso(row.ts),
        "target": row.target,
        "kind": row.target_kind,
        "label": row.label,
        "interface": row.interface,
        "status": row.status,
        "sent": row.sent,
        "received": row.received,
        "loss_pct": row.loss_pct,
        "avg_rtt_ms": row.avg_rtt_ms,
        "min_rtt_ms": row.min_rtt_ms,
        "max_rtt_ms": row.max_rtt_ms,
        "error": row.error,
    }


def _new_accumulator() -> dict:
    return {
        "sent": 0,
        "received": 0,
        "rtt_sum": 0.0,
        "rtt_weight": 0,
        "mins": [],
        "maxs": [],
        "samples": 0,
        "errors": 0,
    }


def _accumulate(acc: dict, probe: UpstreamProbe) -> None:
    sent = probe.sent or 0
    received = probe.received or 0
    acc["sent"] += sent
    acc["received"] += received
    if probe.avg_rtt_ms is not None:
        weight = max(received, 1)
        acc["rtt_sum"] += probe.avg_rtt_ms * weight
        acc["rtt_weight"] += weight
    low = probe.min_rtt_ms if probe.min_rtt_ms is not None else probe.avg_rtt_ms
    high = probe.max_rtt_ms if probe.max_rtt_ms is not None else probe.avg_rtt_ms
    if low is not None:
        acc["mins"].append(low)
    if high is not None:
        acc["maxs"].append(high)
    acc["samples"] += 1
    if probe.status == "error":
        acc["errors"] += 1


def _summary(acc: dict) -> dict:
    sent = acc["sent"]
    received = acc["received"]
    lost = max(sent - received, 0)
    return {
        "sent": sent,
        "received": received,
        "lost": lost,
        "loss_pct": round(lost / sent * 100, 1) if sent else None,
        "avg_rtt_ms": round(acc["rtt_sum"] / acc["rtt_weight"], 2) if acc["rtt_weight"] else None,
        "min_rtt_ms": round(min(acc["mins"]), 2) if acc["mins"] else None,
        "peak_rtt_ms": round(max(acc["maxs"]), 2) if acc["maxs"] else None,
        "samples": acc["samples"],
        "errors": acc["errors"],
    }


def sla_from_summary(summary: dict, config: dict) -> dict:
    """Judge SLA compliance from aggregated sent/received/loss/latency numbers."""
    target = float(config.get("sla_availability_pct") or 99.5)
    loss_limit = float(config.get("loss_warning_pct", 20.0))
    latency_limit = float(config.get("latency_warning_ms", 150.0))
    sent = summary.get("sent") or 0
    received = summary.get("received") or 0
    availability = round(received / sent * 100, 3) if sent else None
    loss_pct = summary.get("loss_pct")
    avg_rtt = summary.get("avg_rtt_ms")
    availability_ok = None if availability is None else availability >= target
    loss_ok = None if loss_pct is None else loss_pct <= loss_limit
    latency_ok = None if avg_rtt is None else avg_rtt <= latency_limit
    checks = [value for value in (availability_ok, loss_ok, latency_ok) if value is not None]
    state = "unknown" if not checks else ("meets" if all(checks) else "breach")
    return {
        "state": state,
        "availability_target_pct": target,
        "availability_pct": availability,
        "availability_ok": availability_ok,
        "loss_limit_pct": loss_limit,
        "loss_ok": loss_ok,
        "latency_limit_ms": latency_limit,
        "latency_ok": latency_ok,
    }


def sla_windows(db: Session, device_id: int, config: dict, now: datetime | None = None) -> dict:
    now = now or utcnow()
    rows = (
        db.query(UpstreamProbe)
        .filter(
            UpstreamProbe.device_id == device_id,
            UpstreamProbe.ts >= now - SLA_SLOW_WINDOW,
            UpstreamProbe.ts < now,
        )
        .order_by(UpstreamProbe.ts)
        .all()
    )
    windows = {}
    for label, duration in (("24h", SLA_FAST_WINDOW), ("7d", SLA_SLOW_WINDOW)):
        start = now - duration
        totals = _new_accumulator()
        by_target: dict[str, dict] = {}
        for probe in rows:
            if probe.ts < start:
                continue
            _accumulate(totals, probe)
            entry = by_target.get(probe.target)
            if entry is None:
                entry = {
                    **_new_accumulator(),
                    "target": probe.target,
                    "label": probe.label,
                    "kind": probe.target_kind,
                    "interface": probe.interface,
                }
                by_target[probe.target] = entry
            _accumulate(entry, probe)
        windows[label] = {
            "start": iso(start),
            "end": iso(now),
            "overall": sla_from_summary(_summary(totals), config),
            "targets": [
                {
                    "target": entry["target"],
                    "label": entry["label"],
                    "kind": entry["kind"],
                    "interface": entry["interface"],
                    **_summary(entry),
                    **sla_from_summary(_summary(entry), config),
                }
                for entry in sorted(by_target.values(), key=lambda item: (item["kind"], item["target"]))
            ],
        }
    return {"generated_at": iso(now), "windows": windows}


def _probe_health(db: Session, device_id: int, config: dict, now: datetime) -> dict:
    """Latest probe result per target, used to tell upstream faults from local demand."""
    interval = max(int(config.get("interval_seconds") or 60), 20)
    probes = (
        db.query(UpstreamProbe)
        .filter(
            UpstreamProbe.device_id == device_id,
            UpstreamProbe.ts >= now - timedelta(minutes=max(15, interval * 3 // 60)),
        )
        .order_by(UpstreamProbe.ts.desc())
        .limit(60)
        .all()
    )
    latest: dict[str, UpstreamProbe] = {}
    for probe in probes:
        key = probe.target or probe.label or f"probe-{probe.id}"
        if key not in latest:
            latest[key] = probe
    loss_limit = float(config.get("loss_warning_pct") or 0)
    rtt_limit = float(config.get("latency_warning_ms") or 0)
    bad = 0
    max_loss = 0.0
    max_rtt = 0.0
    for probe in latest.values():
        loss = float(probe.loss_pct or 0)
        rtt = float(probe.avg_rtt_ms or 0)
        max_loss = max(max_loss, loss)
        max_rtt = max(max_rtt, rtt)
        if probe.status in ("warning", "critical", "error") or loss > loss_limit or rtt > rtt_limit:
            bad += 1
    return {
        "known": bool(latest),
        "degraded": bad > 0,
        "targets": len(latest),
        "bad_targets": bad,
        "loss_pct": round(max_loss, 2) if latest else None,
        "rtt_ms": round(max_rtt, 1) if latest else None,
    }


def _interface_errors_active(db: Session, device_id: int, interface_name: str) -> bool:
    if not interface_name:
        return False
    return (
        db.query(Alert.id)
        .filter(
            Alert.fingerprint == f"{device_id}:interface_errors:{interface_name}",
            Alert.status.in_(("open", "acknowledged")),
        )
        .first()
        is not None
    )


def _link_diagnosis(
    *,
    util: float | None,
    speed: int,
    manual_mbps: float,
    physical_mbps: float | None,
    warning: float,
    critical: float,
    interface_name: str,
    health: dict,
    interface_errors: bool,
) -> dict:
    evidence = {
        "loss_pct": health["loss_pct"],
        "rtt_ms": health["rtt_ms"],
        "degraded_targets": health["bad_targets"],
        "targets": health["targets"],
        "interface_errors": interface_errors,
    }
    if not speed or util is None:
        return {
            "side": "unknown",
            "severity": "unknown",
            "headline": "Utilization unavailable",
            "detail": (
                f"RouterOS reports no speed for {interface_name or 'the upstream interface'}. "
                "Enter the purchased upstream capacity to evaluate utilization and over-subscription."
            ),
            "actions": ["Set the purchased capacity for this link in the Upstream links list."],
            "evidence": evidence,
        }
    capacity = f"{manual_mbps:.0f} Mbps purchased" if manual_mbps else f"{speed / 1e6:.0f} Mbps link"
    upstream_issue = bool(health["degraded"])
    probe_text = ""
    if health["known"]:
        probe_text = (
            f" Probes show {health['loss_pct']}% loss and {health['rtt_ms']} ms RTT "
            f"({health['bad_targets']}/{health['targets']} targets degraded)."
        )
    if util >= 100:
        if upstream_issue:
            return {
                "side": "upstream",
                "severity": "critical",
                "headline": "Over purchased capacity with an upstream fault",
                "detail": (
                    f"Traffic is {util:.1f}% of the {capacity} and the provider path is impaired as well."
                    f"{probe_text} Demand exceeds the plan, and the upstream link is not delivering cleanly."
                ),
                "actions": [
                    "Raise a ticket with the upstream provider with the loss/RTT figures shown here.",
                    "Upgrade the purchased capacity or add a second link for peak demand.",
                    "Apply QoS/queues or rate limits to protect priority traffic at peak.",
                ],
                "evidence": evidence,
            }
        if interface_errors:
            return {
                "side": "ours",
                "severity": "critical",
                "headline": "Over purchased capacity with interface errors",
                "detail": (
                    f"Traffic is {util:.1f}% of the {capacity}. Upstream probes are healthy, but "
                    f"{interface_name} is reporting errors or drops, which point to optics, cabling or the local port."
                ),
                "actions": [
                    f"Inspect the SFP, patch cord and port {interface_name}, and confirm speed/duplex.",
                    "Upgrade the purchased capacity or apply QoS for peak demand.",
                ],
                "evidence": evidence,
            }
        return {
            "side": "ours",
            "severity": "critical",
            "headline": "Over purchased capacity — demand exceeds the plan",
            "detail": (
                f"Traffic is {util:.1f}% of the {capacity} while upstream probes are healthy."
                f"{probe_text} This is a capacity/demand issue on our side, not a provider fault."
            ),
            "actions": [
                "Upgrade the purchased upstream plan or add a second link.",
                "Apply QoS/queues or rate limits so business traffic keeps priority at peak.",
                "Review top applications and heavy subscribers on the Dashboard.",
            ],
            "evidence": evidence,
        }
    if util >= warning:
        if upstream_issue:
            return {
                "side": "upstream",
                "severity": "warning",
                "headline": "Approaching purchased capacity with an upstream fault",
                "detail": (
                    f"Traffic is {util:.1f}% of the {capacity}, and the provider path is impaired as well."
                    f"{probe_text}"
                ),
                "actions": [
                    "Raise a ticket with the upstream provider using these loss/RTT figures.",
                    "Plan a capacity upgrade or apply QoS before peaks push the link over 100%.",
                ],
                "evidence": evidence,
            }
        if interface_errors:
            return {
                "side": "ours",
                "severity": "warning",
                "headline": "Approaching capacity with interface errors",
                "detail": (
                    f"Traffic is {util:.1f}% of the {capacity}. Upstream probes are healthy, but "
                    f"{interface_name} is reporting errors or drops; check optics, cabling and the port."
                ),
                "actions": [
                    f"Inspect the SFP, patch cord and port {interface_name}.",
                    "Plan a capacity upgrade or apply QoS before the link fills.",
                ],
                "evidence": evidence,
            }
        return {
            "side": "ours",
            "severity": "warning",
            "headline": "Approaching purchased capacity",
            "detail": (
                f"Traffic is {util:.1f}% of the {capacity}; upstream probes are healthy. "
                "This is demand growth on our side, not a provider fault."
            ),
            "actions": [
                "Plan a purchased-capacity upgrade before peak traffic reaches 100%.",
                "Apply QoS/queues or rate limits to protect priority traffic.",
            ],
            "evidence": evidence,
        }
    if upstream_issue:
        return {
            "side": "upstream",
            "severity": "warning",
            "headline": "Upstream fault below purchased capacity",
            "detail": (
                f"Traffic is only {util:.1f}% of the {capacity}, but the provider path is impaired."
                f"{probe_text} The bottleneck is not local demand."
            ),
            "actions": [
                "Raise a ticket with the upstream provider with these probe figures.",
                "Check the upstream fiber power and the provider-side port.",
            ],
            "evidence": evidence,
        }
    if interface_errors:
        return {
            "side": "ours",
            "severity": "warning",
            "headline": "Interface errors below purchased capacity",
            "detail": (
                f"Utilization is {util:.1f}% of the {capacity}, but {interface_name} reports errors or drops."
            ),
            "actions": [
                f"Inspect the SFP, patch cord and port {interface_name}, and confirm speed/duplex.",
            ],
            "evidence": evidence,
        }
    return {
        "side": "none",
        "severity": "ok",
        "headline": "Within purchased capacity",
        "detail": f"Traffic is {util:.1f}% of the {capacity}; upstream probes are healthy.",
        "actions": [],
        "evidence": evidence,
    }


def link_snapshot(
    db: Session,
    device_id: int,
    interface_name: str,
    now: datetime | None = None,
    purchased_mbps: float | None = None,
) -> dict | None:
    """Current upstream link utilization against the negotiated interface speed."""
    now = now or utcnow()
    if not interface_name:
        return None
    iface = (
        db.query(Interface)
        .filter(Interface.device_id == device_id, Interface.name == interface_name)
        .first()
    )
    if iface is None:
        return None
    thresholds = get_thresholds(db)
    config = config_values(get_config(db, device_id))
    if purchased_mbps is None:
        manual_mbps = float(config.get("capacity_mbps") or 0)
    else:
        manual_mbps = float(purchased_mbps or 0)
    manual_bps = int(manual_mbps * 1_000_000)
    reported = int(iface.speed_bps or 0)
    speed = manual_bps or reported
    source = "manual" if manual_bps else ("interface" if reported else None)

    def pct(bps: float | None) -> float | None:
        return round((bps or 0) / speed * 100, 1) if speed else None

    peak_bps = None
    if speed:
        peak_bps = (
            db.query(
                func.max(
                    case(
                        (InterfaceMetric.rx_bps > InterfaceMetric.tx_bps, InterfaceMetric.rx_bps),
                        else_=InterfaceMetric.tx_bps,
                    )
                )
            )
            .filter(
                InterfaceMetric.device_id == device_id,
                InterfaceMetric.interface_name == interface_name,
                InterfaceMetric.ts >= now - SLA_FAST_WINDOW,
            )
            .scalar()
        )
    utilization = pct(max(iface.rx_bps or 0, iface.tx_bps or 0))
    health = _probe_health(db, device_id, config, now)
    interface_errors = _interface_errors_active(db, device_id, interface_name)
    diagnosis = _link_diagnosis(
        util=utilization,
        speed=speed,
        manual_mbps=manual_mbps,
        physical_mbps=round(reported / 1e6, 1) if reported else None,
        warning=float(thresholds["link_util_warning_pct"]),
        critical=float(thresholds["link_util_critical_pct"]),
        interface_name=interface_name,
        health=health,
        interface_errors=interface_errors,
    )
    return {
        "interface": iface.name,
        "speed_bps": speed,
        "purchased_mbps": round(manual_mbps, 1) if manual_mbps else None,
        "physical_mbps": round(reported / 1e6, 1) if reported else None,
        "rx_bps": round(iface.rx_bps or 0, 1),
        "tx_bps": round(iface.tx_bps or 0, 1),
        "utilization_pct": utilization,
        "over_capacity": bool(speed and utilization is not None and utilization >= 100),
        "peak_24h_pct": pct(peak_bps),
        "warning_pct": float(thresholds["link_util_warning_pct"]),
        "critical_pct": float(thresholds["link_util_critical_pct"]),
        "alerting": bool(thresholds.get("alert_on_link_utilization", True)),
        "speed_source": source,
        "diagnosis": diagnosis,
    }


def links_snapshot(
    db: Session, device: Device, detection: dict, config: dict, now: datetime | None = None
) -> list[dict]:
    now = now or utcnow()
    snapshots = []
    for entry in link_entries(db, device, detection, config):
        snapshot = link_snapshot(
            db, device.id, entry["interface"], now, purchased_mbps=entry["purchased_mbps"]
        )
        if snapshot is None:
            continue
        snapshot.update(
            {
                "role": entry["role"],
                "monitored": entry["monitored"],
                "addresses": entry["addresses"],
                "gateway": entry["gateway"],
                "p2p_ip": entry["p2p_ip"],
                "confidence": entry["confidence"],
            }
        )
        snapshots.append(snapshot)
    return snapshots


def worst_link(snapshots: list[dict], primary_interface: str) -> dict | None:
    """Hot links win so fleet boards never hide a congested secondary WAN."""
    monitored = [item for item in snapshots if item.get("monitored")]
    hot = [
        item
        for item in monitored
        if item.get("utilization_pct") is not None
        and item["utilization_pct"] >= item.get("warning_pct", 70)
    ]
    if hot:
        return max(
            hot,
            key=lambda item: (
                item["utilization_pct"] >= item.get("critical_pct", 90),
                item["utilization_pct"],
            ),
        )
    measured = [item for item in monitored if item.get("utilization_pct") is not None]
    if measured:
        return max(measured, key=lambda item: item["utilization_pct"])
    for item in snapshots:
        if item["interface"] == primary_interface:
            return item
    return snapshots[0] if snapshots else None


def _alert_summary(alert) -> dict:
    parts = alert.fingerprint.split(":", 2)
    return {
        "id": alert.id,
        "title": alert.title,
        "severity": alert.severity,
        "rule": alert.rule,
        "subject": parts[2] if len(parts) > 2 else "",
    }


def _apply_link_utilization(
    db: Session,
    device: Device,
    interface_name: str,
    now: datetime,
    *,
    active: bool = True,
    purchased_mbps: float | None = None,
) -> list[tuple[str, object]]:
    events: list[tuple[str, object]] = []
    if not interface_name:
        return events
    thresholds = get_thresholds(db)
    fingerprint = f"{device.id}:link_utilization:{interface_name}"
    over_fingerprint = f"{device.id}:link_capacity_exceeded:{interface_name}"

    def resolve(fp: str) -> None:
        alert = resolve_by_fingerprint(db, fp, now)
        if alert is not None:
            events.append(("resolved", alert))

    iface = (
        db.query(Interface)
        .filter(Interface.device_id == device.id, Interface.name == interface_name)
        .first()
    )
    config = config_values(get_config(db, device.id))
    if purchased_mbps is None:
        manual_mbps = float(config.get("capacity_mbps") or 0)
    else:
        manual_mbps = float(purchased_mbps or 0)
    manual_bps = int(manual_mbps * 1_000_000)
    reported = int(iface.speed_bps or 0) if iface else 0
    speed = manual_bps or reported
    if not active or not thresholds.get("alert_on_link_utilization", True) or iface is None or not speed:
        resolve(fingerprint)
        resolve(over_fingerprint)
        return events

    util = max(iface.rx_bps or 0, iface.tx_bps or 0) / speed * 100
    warning = float(thresholds["link_util_warning_pct"])
    critical = float(thresholds["link_util_critical_pct"])
    diagnosis = _link_diagnosis(
        util=round(util, 1),
        speed=speed,
        manual_mbps=manual_mbps,
        physical_mbps=round(reported / 1e6, 1) if reported else None,
        warning=warning,
        critical=critical,
        interface_name=interface_name,
        health=_probe_health(db, device.id, config, now),
        interface_errors=_interface_errors_active(db, device.id, interface_name),
    )
    capacity = f"purchased {speed / 1e6:.0f} Mbps" if manual_bps else f"{speed / 1e6:.0f} Mbps link"
    advice = f" {diagnosis['headline']}. {diagnosis['detail']}"
    if diagnosis["actions"]:
        actions = "; ".join(action.rstrip(".") for action in diagnosis["actions"][:2])
        advice += f" Next: {actions}."
    message = (
        f"{interface_name} is at {util:.1f}% of the {capacity} "
        f"(rx {round((iface.rx_bps or 0) / 1e6)} / tx {round((iface.tx_bps or 0) / 1e6)} Mbps)."
        f"{advice}"
    )

    if util >= 100:
        resolve(fingerprint)
        if manual_bps:
            demand_mbps = max(iface.rx_bps or 0, iface.tx_bps or 0) / 1e6
            message += (
                f" Upgrade: move the purchased capacity from {speed / 1e6:.0f} Mbps to at least"
                f" {math.ceil(demand_mbps)} Mbps (peak demand {demand_mbps:.1f} Mbps)."
            )
        alert = raise_alert(
            db,
            device,
            rule="link_capacity_exceeded",
            severity="critical",
            title=(
                f"Upstream link {interface_name} over purchased capacity on {device.name}"
                " — upgrade bandwidth or add a second link"
            ),
            message=message,
            subject=interface_name,
            value=round(util, 1),
            threshold=100,
            now=now,
        )
        if alert is not None:
            events.append(("created", alert))
        return events

    resolve(over_fingerprint)
    if util < warning:
        resolve(fingerprint)
        return events

    severity = "critical" if util >= critical else "warning"
    level = critical if severity == "critical" else warning
    alert = raise_alert(
        db,
        device,
        rule="link_utilization",
        severity=severity,
        title=f"Upstream link {interface_name} near congestion on {device.name}",
        message=message,
        subject=interface_name,
        value=round(util, 1),
        threshold=level,
        now=now,
    )
    if alert is not None:
        events.append(("created", alert))
    return events


def _link_alert_subject(alert: Alert) -> str:
    parts = alert.fingerprint.split(":", 2)
    return parts[2] if len(parts) > 2 else ""


def _resolve_stale_link_alerts(
    db: Session, device: Device, keep: set[str], now: datetime
) -> list[dict]:
    resolved = []
    rows = (
        db.query(Alert)
        .filter(
            Alert.device_id == device.id,
            Alert.rule.in_(("link_utilization", "link_capacity_exceeded")),
            Alert.status.in_(("open", "acknowledged")),
        )
        .all()
    )
    for alert in rows:
        if _link_alert_subject(alert) in keep:
            continue
        cleared = resolve_by_fingerprint(db, alert.fingerprint, now)
        if cleared is not None:
            resolved.append(_alert_summary(cleared))
    return resolved


def daily(db: Session, device_id: int, start: datetime, end: datetime) -> dict:
    rows = (
        db.query(UpstreamProbe)
        .filter(
            UpstreamProbe.device_id == device_id,
            UpstreamProbe.ts >= start,
            UpstreamProbe.ts < end,
        )
        .order_by(UpstreamProbe.ts)
        .all()
    )
    seconds = max(int((end - start).total_seconds()), 1)
    bucket_count = max(1, -(-seconds // DAY_BUCKET_SECONDS))
    buckets = [_new_accumulator() for _ in range(bucket_count)]
    totals = _new_accumulator()
    by_target: dict[str, dict] = {}

    for probe in rows:
        offset = int((probe.ts - start).total_seconds() // DAY_BUCKET_SECONDS)
        bucket_index = min(max(offset, 0), bucket_count - 1)
        _accumulate(buckets[bucket_index], probe)
        _accumulate(totals, probe)
        entry = by_target.get(probe.target)
        if entry is None:
            entry = {
                **_new_accumulator(),
                "target": probe.target,
                "label": probe.label,
                "kind": probe.target_kind,
                "interface": probe.interface,
                "buckets": [_new_accumulator() for _ in range(bucket_count)],
            }
            by_target[probe.target] = entry
        _accumulate(entry["buckets"][bucket_index], probe)
        _accumulate(entry, probe)

    return {
        "start": iso(start),
        "end": iso(end),
        "bucket_seconds": DAY_BUCKET_SECONDS,
        "totals": _summary(totals),
        "targets": [
            {
                "target": entry["target"],
                "label": entry["label"],
                "kind": entry["kind"],
                "interface": entry["interface"],
                **_summary(entry),
                "buckets": [
                    {"ts": iso(start + timedelta(seconds=index * DAY_BUCKET_SECONDS)), **_summary(acc)}
                    for index, acc in enumerate(entry["buckets"])
                ],
            }
            for entry in by_target.values()
        ],
        "buckets": [
            {"ts": iso(start + timedelta(seconds=index * DAY_BUCKET_SECONDS)), **_summary(acc)}
            for index, acc in enumerate(buckets)
        ],
    }


def fleet_daily(db: Session, start: datetime, end: datetime, site_id: int | None = None) -> dict:
    query = db.query(Device).options(joinedload(Device.site)).order_by(Device.name)
    if site_id is not None:
        query = query.filter(Device.site_id == site_id)
    devices = query.all()
    device_ids = [device.id for device in devices]

    rows: list[UpstreamProbe] = []
    configs: dict[int, UpstreamMonitorConfig] = {}
    interfaces: dict[tuple[int, str], Interface] = {}
    if device_ids:
        rows = (
            db.query(UpstreamProbe)
            .filter(
                UpstreamProbe.device_id.in_(device_ids),
                UpstreamProbe.ts >= start,
                UpstreamProbe.ts < end,
            )
            .order_by(UpstreamProbe.ts)
            .all()
        )
        configs = {
            row.device_id: row
            for row in db.query(UpstreamMonitorConfig)
            .filter(UpstreamMonitorConfig.device_id.in_(device_ids))
            .all()
        }
        interfaces = {
            (iface.device_id, iface.name): iface
            for iface in db.query(Interface).filter(Interface.device_id.in_(device_ids)).all()
        }

    seconds = max(int((end - start).total_seconds()), 1)
    bucket_count = max(1, -(-seconds // DAY_BUCKET_SECONDS))
    by_device: dict[int, dict] = {}
    fleet_totals = _new_accumulator()

    for probe in rows:
        entry = by_device.get(probe.device_id)
        if entry is None:
            entry = {
                "buckets": [_new_accumulator() for _ in range(bucket_count)],
                "totals": _new_accumulator(),
                "targets": set(),
                "target_breakdown": {},
                "interface": "",
            }
            by_device[probe.device_id] = entry
        offset = int((probe.ts - start).total_seconds() // DAY_BUCKET_SECONDS)
        bucket_index = min(max(offset, 0), bucket_count - 1)
        _accumulate(entry["buckets"][bucket_index], probe)
        _accumulate(entry["totals"], probe)
        _accumulate(fleet_totals, probe)
        if probe.target:
            entry["targets"].add(probe.target)
            target_entry = entry["target_breakdown"].get(probe.target)
            if target_entry is None:
                target_entry = {
                    **_new_accumulator(),
                    "target": probe.target,
                    "label": probe.label,
                    "kind": probe.target_kind,
                    "interface": probe.interface,
                    "buckets": [_new_accumulator() for _ in range(bucket_count)],
                }
                entry["target_breakdown"][probe.target] = target_entry
            _accumulate(target_entry["buckets"][bucket_index], probe)
            _accumulate(target_entry, probe)
        if probe.interface:
            entry["interface"] = probe.interface

    device_rows = []
    for device in devices:
        values = config_values(configs.get(device.id))
        entry = by_device.get(device.id)
        interface = (entry["interface"] if entry else "") or values["upstream_interface"]
        interface_row = interfaces.get((device.id, interface))
        buckets = entry["buckets"] if entry else [_new_accumulator() for _ in range(bucket_count)]
        totals = _summary(entry["totals"]) if entry else _summary(_new_accumulator())
        target_breakdown = (
            sorted(
                entry["target_breakdown"].values(),
                key=lambda item: (item["kind"], item["label"] or item["target"], item["target"]),
            )
            if entry
            else []
        )
        device_rows.append(
            {
                "device_id": device.id,
                "name": device.name,
                "site_id": device.site_id,
                "site_name": device.site.name if device.site else None,
                "status": device.status,
                "enabled": values["enabled"],
                "interface": interface,
                "optical": bool(interface_row and interface_row.sfp_present),
                "targets": sorted(entry["targets"]) if entry else [],
                "loss_warning_pct": values["loss_warning_pct"],
                "loss_critical_pct": values["loss_critical_pct"],
                "latency_warning_ms": values["latency_warning_ms"],
                "latency_critical_ms": values["latency_critical_ms"],
                "sla": sla_from_summary(totals, values),
                **totals,
                "buckets": [
                    {"ts": iso(start + timedelta(seconds=index * DAY_BUCKET_SECONDS)), **_summary(acc)}
                    for index, acc in enumerate(buckets)
                ],
                "target_breakdown": [
                    {
                        "target": target["target"],
                        "label": target["label"],
                        "kind": target["kind"],
                        "interface": target["interface"],
                        **_summary(target),
                        "sla": sla_from_summary(_summary(target), values),
                        "buckets": [
                            {
                                "ts": iso(start + timedelta(seconds=index * DAY_BUCKET_SECONDS)),
                                **_summary(acc),
                            }
                            for index, acc in enumerate(target["buckets"])
                        ],
                    }
                    for target in target_breakdown
                ],
            }
        )

    return {
        "start": iso(start),
        "end": iso(end),
        "bucket_seconds": DAY_BUCKET_SECONDS,
        "generated_at": iso(utcnow()),
        "totals": _summary(fleet_totals),
        "devices": device_rows,
    }


def history_bucket_seconds(window: timedelta) -> int:
    seconds = window.total_seconds()
    if seconds <= 1.5 * 3600:
        return 60
    if seconds <= 3 * 3600:
        return 120
    if seconds <= 9 * 3600:
        return 300
    if seconds <= 27 * 3600:
        return 900
    if seconds <= 7 * 86400:
        return 1800
    return 3600


def history(db: Session, device_id: int, start: datetime, end: datetime) -> dict:
    """Bucket raw probes adaptively so 1h views stay fine-grained and 24h stays readable."""
    bucket_seconds = history_bucket_seconds(end - start)
    seconds = max(int((end - start).total_seconds()), 1)
    bucket_count = max(1, -(-seconds // bucket_seconds))
    rows = (
        db.query(UpstreamProbe)
        .filter(
            UpstreamProbe.device_id == device_id,
            UpstreamProbe.ts >= start,
            UpstreamProbe.ts < end,
        )
        .order_by(UpstreamProbe.ts)
        .all()
    )
    totals = _new_accumulator()
    combined = [_new_accumulator() for _ in range(bucket_count)]
    by_target: dict[str, dict] = {}

    for probe in rows:
        index = min(max(int((probe.ts - start).total_seconds() // bucket_seconds), 0), bucket_count - 1)
        _accumulate(totals, probe)
        _accumulate(combined[index], probe)
        entry = by_target.get(probe.target)
        if entry is None:
            entry = {
                **_new_accumulator(),
                "target": probe.target,
                "label": probe.label,
                "kind": probe.target_kind,
                "interface": probe.interface,
                "buckets": [_new_accumulator() for _ in range(bucket_count)],
            }
            by_target[probe.target] = entry
        _accumulate(entry, probe)
        _accumulate(entry["buckets"][index], probe)

    def bucket_payload(acc: dict, index: int) -> dict:
        return {"ts": iso(start + timedelta(seconds=index * bucket_seconds)), **_summary(acc)}

    return {
        "start": iso(start),
        "end": iso(end),
        "bucket_seconds": bucket_seconds,
        "totals": _summary(totals),
        "buckets": [bucket_payload(acc, index) for index, acc in enumerate(combined)],
        "targets": [
            {
                "target": entry["target"],
                "label": entry["label"],
                "kind": entry["kind"],
                "interface": entry["interface"],
                **_summary(entry),
                "buckets": [bucket_payload(acc, index) for index, acc in enumerate(entry["buckets"])],
            }
            for entry in sorted(
                by_target.values(),
                key=lambda item: (item["kind"], item["label"] or item["target"], item["target"]),
            )
        ],
    }


def payload(db: Session, device: Device, *, refresh_detection: bool = False) -> dict:
    row = get_config(db, device.id)
    config = config_values(row)
    detection = detect(db, device, refresh=refresh_detection)
    interface, targets = resolve_targets(detection, config)

    rows = (
        db.query(UpstreamProbe)
        .filter(
            UpstreamProbe.device_id == device.id,
            UpstreamProbe.ts >= utcnow() - timedelta(hours=HISTORY_HOURS),
        )
        .order_by(UpstreamProbe.ts.desc())
        .limit(6000)
        .all()
    )
    latest: dict[str, UpstreamProbe] = {}
    series = []
    for probe in rows:
        latest.setdefault(probe.target, probe)
        series.append(
            {
                "ts": iso(probe.ts),
                "target": probe.target,
                "loss_pct": probe.loss_pct,
                "avg_rtt_ms": probe.avg_rtt_ms,
                "min_rtt_ms": probe.min_rtt_ms,
                "max_rtt_ms": probe.max_rtt_ms,
                "status": probe.status,
            }
        )
    series.sort(key=lambda item: item["ts"] or "")

    target_payload = []
    worst = "unknown"
    worst_rank = 0
    for target in targets:
        probe = latest.get(target.target)
        status = probe.status if probe else "unknown"
        if config["enabled"] and status != "unknown":
            rank = _STATUS_RANK.get(status, 0)
            if rank > worst_rank:
                worst_rank = rank
                worst = status
        target_payload.append(
            {
                "target": target.target,
                "kind": target.kind,
                "label": target.label,
                "interface": target.interface,
                "latest": _probe_dict(probe),
                "status": status,
            }
        )

    if not config["enabled"]:
        state = "disabled"
    elif not targets:
        state = "unconfigured"
    elif worst_rank == 0:
        state = "unknown"
    else:
        state = worst
    checked = max((probe.ts for probe in latest.values()), default=None)
    links = links_snapshot(db, device, detection, config)

    return {
        "detection": detection,
        "config": {**config, "source": "manual" if config["upstream_interface"] else "auto"},
        "effective_interface": interface,
        "targets": target_payload,
        "link": worst_link(links, interface),
        "links": links,
        "sla": sla_windows(db, device.id, config),
        "status": {
            "state": state,
            "checked_at": iso(checked),
            "targets": len(targets),
            "degraded_targets": sum(
                1 for item in target_payload if item["status"] in ("warning", "critical", "error")
            ),
        },
        "series": series,
    }


def cleanup(db: Session) -> None:
    cutoff = utcnow() - timedelta(days=KEEP_DAYS)
    while True:
        ids = [row[0] for row in db.query(UpstreamProbe.id).filter(UpstreamProbe.ts < cutoff).limit(5000).all()]
        if not ids:
            return
        db.query(UpstreamProbe).filter(UpstreamProbe.id.in_(ids)).delete(synchronize_session=False)
        db.commit()


def interface_exists(db: Session, device_id: int, name: str) -> bool:
    if not name:
        return True
    return (
        db.query(Interface.id)
        .filter(Interface.device_id == device_id, Interface.name == name)
        .first()
        is not None
    )
