import csv
import io
from datetime import date, datetime, timedelta

from sqlalchemy import func
from sqlalchemy.orm import Session

from ..models import Alert, Device, Interface, Site, UpstreamProbe, utcnow
from ..settings_service import get_reports, save_reports
from . import notifications

FIBER_RULES = {"fiber_rx_loss", "fiber_rx_low", "fiber_tx_fault"}


def _bounds(start: date, days: int) -> tuple[datetime, datetime]:
    start_dt = datetime(start.year, start.month, start.day)
    return start_dt, start_dt + timedelta(days=days)


def build_report(db: Session, start: date, days: int = 1) -> dict:
    start_dt, end_dt = _bounds(start, days)
    sites = {site.id: site for site in db.query(Site).all()}
    devices = db.query(Device).order_by(Device.name).all()

    probe_rows = (
        db.query(
            UpstreamProbe.device_id,
            UpstreamProbe.target,
            UpstreamProbe.label,
            func.coalesce(func.sum(UpstreamProbe.sent), 0),
            func.coalesce(func.sum(UpstreamProbe.received), 0),
            func.avg(UpstreamProbe.avg_rtt_ms),
            func.max(UpstreamProbe.max_rtt_ms),
            func.count(UpstreamProbe.id),
        )
        .filter(UpstreamProbe.ts >= start_dt, UpstreamProbe.ts < end_dt)
        .group_by(UpstreamProbe.device_id, UpstreamProbe.target, UpstreamProbe.label)
        .all()
    )

    alert_rows = (
        db.query(Alert.device_id, Alert.severity, Alert.rule, func.count(Alert.id))
        .filter(Alert.created_at >= start_dt, Alert.created_at < end_dt)
        .group_by(Alert.device_id, Alert.severity, Alert.rule)
        .all()
    )
    open_rows = (
        db.query(Alert.device_id, func.count(Alert.id))
        .filter(Alert.status.in_(["open", "acknowledged"]))
        .group_by(Alert.device_id)
        .all()
    )
    down_rows = (
        db.query(Interface.device_id, func.count(Interface.id))
        .filter(Interface.disabled.is_(False), Interface.running.is_(False))
        .group_by(Interface.device_id)
        .all()
    )

    open_alerts = {device_id: count for device_id, count in open_rows}
    interfaces_down = {device_id: count for device_id, count in down_rows}

    probes_by_device: dict[int, list] = {}
    for row in probe_rows:
        probes_by_device.setdefault(row[0], []).append(row)

    alerts_by_device: dict[int, dict] = {}
    for device_id, severity, rule, count in alert_rows:
        bucket = alerts_by_device.setdefault(device_id, {"opened": 0, "critical": 0, "warning": 0, "fiber": 0})
        bucket["opened"] += count
        if severity == "critical":
            bucket["critical"] += count
        elif severity == "warning":
            bucket["warning"] += count
        if rule in FIBER_RULES:
            bucket["fiber"] += count

    rows = []
    for device in devices:
        sent = received = probes = 0
        rtt_weighted = 0.0
        avg_rtt = 0.0
        peak_rtt = None
        worst_target = None
        worst_loss = None
        worst_rtt = None
        for _, target, label, p_sent, p_received, p_avg, p_peak, p_count in probes_by_device.get(device.id, []):
            probes += p_count
            sent += p_sent
            received += p_received
            if p_avg is not None:
                avg_rtt += float(p_avg) * p_count
                rtt_weighted += p_count
            if p_peak is not None and (peak_rtt is None or p_peak > peak_rtt):
                peak_rtt = p_peak
            loss_pct = ((p_sent - p_received) / p_sent * 100.0) if p_sent else None
            if loss_pct is not None and (worst_loss is None or loss_pct > worst_loss):
                worst_loss = loss_pct
                worst_target = f"{target} ({label})" if label else target
                worst_rtt = float(p_avg) if p_avg is not None else None
        lost = max(sent - received, 0)
        alert_bucket = alerts_by_device.get(device.id, {})
        rows.append(
            {
                "device_id": device.id,
                "device": device.name,
                "site": sites[device.site_id].name if device.site_id in sites else None,
                "status": device.status,
                "probes": probes,
                "sent": sent,
                "received": received,
                "lost": lost,
                "loss_pct": round(lost / sent * 100.0, 2) if sent else None,
                "avg_rtt_ms": round(avg_rtt / rtt_weighted, 2) if rtt_weighted else None,
                "peak_rtt_ms": round(float(peak_rtt), 2) if peak_rtt is not None else None,
                "worst_target": worst_target,
                "worst_loss_pct": round(worst_loss, 2) if worst_loss is not None else None,
                "worst_rtt_ms": round(worst_rtt, 2) if worst_rtt is not None else None,
                "alerts_opened": alert_bucket.get("opened", 0),
                "critical_alerts": alert_bucket.get("critical", 0),
                "warning_alerts": alert_bucket.get("warning", 0),
                "fiber_alerts": alert_bucket.get("fiber", 0),
                "open_alerts": open_alerts.get(device.id, 0),
                "interfaces_down": interfaces_down.get(device.id, 0),
            }
        )

    total_sent = sum(row["sent"] for row in rows)
    total_received = sum(row["received"] for row in rows)
    total_lost = sum(row["lost"] for row in rows)
    reporting = [row for row in rows if row["probes"] > 0]
    worst_loss_row = max(reporting, key=lambda row: row["worst_loss_pct"] or 0, default=None)
    return {
        "start": start.isoformat(),
        "days": days,
        "generated_at": utcnow().replace(microsecond=0).isoformat() + "Z",
        "totals": {
            "devices": len(rows),
            "reporting_devices": len(reporting),
            "probes": sum(row["probes"] for row in rows),
            "sent": total_sent,
            "received": total_received,
            "lost": total_lost,
            "loss_pct": round(total_lost / total_sent * 100.0, 2) if total_sent else None,
            "alerts_opened": sum(row["alerts_opened"] for row in rows),
            "critical_alerts": sum(row["critical_alerts"] for row in rows),
            "interfaces_down": sum(row["interfaces_down"] for row in rows),
            "worst_loss_device": worst_loss_row["device"] if worst_loss_row else None,
            "worst_loss_pct": worst_loss_row["worst_loss_pct"] if worst_loss_row else None,
        },
        "devices": rows,
    }


CSV_FIELDS = [
    "device",
    "site",
    "status",
    "probes",
    "sent",
    "received",
    "lost",
    "loss_pct",
    "avg_rtt_ms",
    "peak_rtt_ms",
    "worst_target",
    "worst_loss_pct",
    "worst_rtt_ms",
    "alerts_opened",
    "critical_alerts",
    "warning_alerts",
    "fiber_alerts",
    "open_alerts",
    "interfaces_down",
]


def report_csv(report: dict) -> str:
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=CSV_FIELDS, extrasaction="ignore")
    writer.writeheader()
    for row in report["devices"]:
        writer.writerow(row)
    return buffer.getvalue()


ALERT_CSV_FIELDS = [
    "created_at",
    "status",
    "severity",
    "rule",
    "device",
    "site",
    "title",
    "message",
    "resolved_at",
]


def _stamp(value: datetime | None) -> str:
    return value.isoformat() + "Z" if value else ""


def alert_csv(db: Session, start: date, days: int = 1) -> str:
    start_dt, end_dt = _bounds(start, days)
    devices = {device.id: device for device in db.query(Device).all()}
    sites = {site.id: site for site in db.query(Site).all()}
    alerts = (
        db.query(Alert)
        .filter(Alert.created_at >= start_dt, Alert.created_at < end_dt)
        .order_by(Alert.created_at)
        .all()
    )
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=ALERT_CSV_FIELDS)
    writer.writeheader()
    for alert in alerts:
        device = devices.get(alert.device_id)
        site = sites.get(alert.site_id) or (sites.get(device.site_id) if device else None)
        writer.writerow(
            {
                "created_at": _stamp(alert.created_at),
                "status": alert.status,
                "severity": alert.severity,
                "rule": alert.rule,
                "device": device.name if device else "",
                "site": site.name if site else "",
                "title": alert.title,
                "message": alert.message,
                "resolved_at": _stamp(alert.resolved_at),
            }
        )
    return buffer.getvalue()


def _plain_text(report: dict) -> tuple[str, str]:
    totals = report["totals"]
    span = report["start"] if report["days"] == 1 else f"{report['start']} (+{report['days'] - 1}d)"
    subject = f"NetPilot report · {span}"
    lines = [
        f"NetPilot network report — {span}",
        "",
        f"Routers: {totals['devices']} ({totals['reporting_devices']} reporting probes)",
        f"Probes: {totals['probes']} · packets sent {totals['sent']} · lost {totals['lost']}"
        + (f" ({totals['loss_pct']:.2f}%)" if totals["loss_pct"] is not None else ""),
        f"Alerts opened: {totals['alerts_opened']} ({totals['critical_alerts']} critical)",
        f"Interfaces down now: {totals['interfaces_down']}",
    ]
    if totals.get("worst_loss_device"):
        lines.append(f"Worst upstream loss: {totals['worst_loss_device']} at {totals['worst_loss_pct']:.2f}%")
    lines.append("")
    for row in report["devices"]:
        if not row["probes"] and not row["open_alerts"] and not row["interfaces_down"]:
            continue
        loss = f"{row['loss_pct']:.2f}%" if row["loss_pct"] is not None else "—"
        rtt = f"{row['avg_rtt_ms']:.0f} ms" if row["avg_rtt_ms"] is not None else "—"
        lines.append(
            f"- {row['device']}: loss {loss}, avg RTT {rtt}, "
            f"open alerts {row['open_alerts']}, interfaces down {row['interfaces_down']}"
        )
    lines.extend(["", "Generated by NetPilot AI"])
    return subject, "\n".join(lines)


def maybe_send_scheduled_report(db: Session) -> dict:
    cfg = get_reports(db)
    if not cfg.get("enabled"):
        return {"sent": False, "reason": "disabled"}
    now = utcnow()
    if now.hour != int(cfg.get("hour_utc", 7)):
        return {"sent": False, "reason": "outside window"}
    today = now.date().isoformat()
    last_sent = cfg.get("last_sent") or ""
    if cfg.get("frequency") == "weekly":
        if now.weekday() != 0:
            return {"sent": False, "reason": "not monday"}
        if last_sent and (now.date() - date.fromisoformat(last_sent)).days < 7:
            return {"sent": False, "reason": "already sent"}
        start, days = now.date() - timedelta(days=7), 7
    else:
        if last_sent == today:
            return {"sent": False, "reason": "already sent"}
        start, days = now.date() - timedelta(days=1), 1
    if last_sent == today:
        return {"sent": False, "reason": "already sent"}

    notify_cfg = notifications.reveal_notifications(db)
    if not (notify_cfg.get("email_enabled") and notify_cfg.get("smtp_host")):
        return {"sent": False, "reason": "email not configured"}
    recipients = (cfg.get("recipients") or "").strip() or (notify_cfg.get("smtp_to") or "")
    notify_cfg["smtp_to"] = recipients
    notify_cfg = notifications.with_portal_recipients(db, notify_cfg)
    if not (notify_cfg.get("smtp_to") or "").strip():
        return {"sent": False, "reason": "no recipients"}

    report = build_report(db, start, days)
    subject, text = _plain_text(report)
    try:
        notifications._send_email(notify_cfg, subject, text)
    except notifications.NotificationError as exc:
        return {"sent": False, "reason": str(exc)}
    cfg["last_sent"] = today
    save_reports(db, cfg)
    return {"sent": True, "start": report["start"], "days": days}
