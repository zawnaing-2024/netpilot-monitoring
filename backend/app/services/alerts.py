from datetime import datetime
from dataclasses import dataclass

from sqlalchemy.orm import Session

from ..models import Alert, Device, Incident, utcnow
from ..settings_service import get_thresholds
from .maintenance import active_window
from .mikrotik.base import SystemSnapshot

ACTIVE_ALERT_STATUSES = ("open", "acknowledged", "suppressed")


@dataclass
class InterfaceDelta:
    name: str
    rx_bps: float
    tx_bps: float
    error_delta: int
    drop_delta: int


def _active_alert(db: Session, fingerprint: str) -> Alert | None:
    return (
        db.query(Alert)
        .filter(Alert.fingerprint == fingerprint, Alert.status.in_(ACTIVE_ALERT_STATUSES))
        .first()
    )


def _attach_incident(db: Session, alert: Alert, device: Device, now: datetime) -> None:
    incident = (
        db.query(Incident)
        .filter(Incident.device_id == device.id, Incident.status.in_(["open", "investigating"]))
        .first()
    )
    if incident is None:
        incident = Incident(
            title=f"{device.name}: {alert.title}",
            summary=alert.message,
            severity="critical",
            status="open",
            site_id=device.site_id,
            device_id=device.id,
            created_at=now,
            updated_at=now,
        )
        db.add(incident)
        db.flush()
    alert.incident_id = incident.id
    incident.updated_at = now


def raise_alert(
    db: Session,
    device: Device,
    *,
    rule: str,
    severity: str,
    title: str,
    message: str,
    subject: str = "",
    value: float | None = None,
    threshold: float | None = None,
    now: datetime | None = None,
) -> Alert | None:
    now = now or utcnow()
    fingerprint = f"{device.id}:{rule}" + (f":{subject}" if subject else "")
    window = active_window(db, device, now)
    existing = _active_alert(db, fingerprint)
    if existing is not None:
        existing.last_seen_at = now
        existing.severity = severity
        existing.message = message
        existing.value = value
        existing.threshold = threshold
        if existing.status == "suppressed" and window is None:
            existing.status = "open"
            if severity == "critical":
                _attach_incident(db, existing, device, now)
            return existing
        return None
    alert = Alert(
        fingerprint=fingerprint,
        rule=rule,
        severity=severity,
        title=title,
        message=message,
        status="suppressed" if window is not None else "open",
        device_id=device.id,
        site_id=device.site_id,
        value=value,
        threshold=threshold,
        created_at=now,
        last_seen_at=now,
    )
    db.add(alert)
    db.flush()
    if window is not None:
        return None
    if severity == "critical":
        _attach_incident(db, alert, device, now)
    return alert


def resolve_alert(db: Session, alert: Alert, now: datetime | None = None) -> None:
    now = now or utcnow()
    alert.status = "resolved"
    alert.resolved_at = now
    alert.last_seen_at = now
    db.flush()
    if alert.incident_id:
        remaining = (
            db.query(Alert)
            .filter(
                Alert.incident_id == alert.incident_id,
                Alert.id != alert.id,
                Alert.status.in_(["open", "acknowledged"]),
            )
            .count()
        )
        if remaining == 0:
            incident = db.get(Incident, alert.incident_id)
            if incident and incident.status != "resolved":
                incident.status = "resolved"
                incident.resolved_at = now
                incident.updated_at = now


def _resolve_by_fingerprint(db: Session, fingerprint: str, now: datetime) -> Alert | None:
    alert = _active_alert(db, fingerprint)
    if alert:
        resolve_alert(db, alert, now)
        return alert
    return None


def resolve_by_fingerprint(db: Session, fingerprint: str, now: datetime | None = None) -> Alert | None:
    return _resolve_by_fingerprint(db, fingerprint, now or utcnow())


def _interface_in_use(iface, addressed: set[str]) -> bool:
    # Empty, unconfigured ports are often down simply because nothing is plugged in.
    return bool(
        iface.comment
        or iface.name in addressed
        or (iface.rx_bytes or 0) + (iface.tx_bytes or 0) > 0
        or iface.sfp_present
    )


def evaluate(
    db: Session,
    device: Device,
    snapshot: SystemSnapshot | None,
    deltas: list[InterfaceDelta],
    *,
    reachable: bool = True,
    error: str | None = None,
    now: datetime | None = None,
) -> dict:
    now = now or utcnow()
    thresholds = get_thresholds(db)
    created: list[Alert] = []
    resolved: list[Alert] = []

    unreachable_fp = f"{device.id}:device_unreachable"

    if not reachable:
        new_alert = raise_alert(
            db,
            device,
            rule="device_unreachable",
            severity="critical",
            title=f"{device.name} is unreachable",
            message=error or "The router did not respond to the last polling attempt.",
            now=now,
        )
        if new_alert:
            created.append(new_alert)
        for fingerprint, alert in _active_state_alerts(db, device.id):
            if fingerprint == unreachable_fp:
                continue
            resolve_alert(db, alert, now)
            resolved.append(alert)
        return _result(created, resolved)

    resolved_alert = _resolve_by_fingerprint(db, unreachable_fp, now)
    if resolved_alert:
        resolved.append(resolved_alert)

    if snapshot is None:
        return _result(created, resolved)

    cpu = snapshot.cpu_load
    if cpu is not None:
        if cpu >= float(thresholds["cpu_critical"]):
            alert = raise_alert(
                db,
                device,
                rule="cpu_high",
                severity="critical",
                title=f"CPU critical on {device.name}",
                message=f"CPU load is {cpu:.0f}% (critical threshold {thresholds['cpu_critical']:.0f}%).",
                value=cpu,
                threshold=float(thresholds["cpu_critical"]),
                now=now,
            )
            if alert:
                created.append(alert)
        elif cpu >= float(thresholds["cpu_warning"]):
            alert = raise_alert(
                db,
                device,
                rule="cpu_high",
                severity="warning",
                title=f"High CPU on {device.name}",
                message=f"CPU load is {cpu:.0f}% (warning threshold {thresholds['cpu_warning']:.0f}%).",
                value=cpu,
                threshold=float(thresholds["cpu_warning"]),
                now=now,
            )
            if alert:
                created.append(alert)
        else:
            resolved_alert = _resolve_by_fingerprint(db, f"{device.id}:cpu_high", now)
            if resolved_alert:
                resolved.append(resolved_alert)

    memory = snapshot.memory_used_pct
    if memory is not None:
        if memory >= float(thresholds["memory_critical"]):
            alert = raise_alert(
                db,
                device,
                rule="memory_high",
                severity="critical",
                title=f"Memory critical on {device.name}",
                message=f"Memory usage is {memory:.0f}% (critical threshold {thresholds['memory_critical']:.0f}%).",
                value=memory,
                threshold=float(thresholds["memory_critical"]),
                now=now,
            )
            if alert:
                created.append(alert)
        elif memory >= float(thresholds["memory_warning"]):
            alert = raise_alert(
                db,
                device,
                rule="memory_high",
                severity="warning",
                title=f"High memory usage on {device.name}",
                message=f"Memory usage is {memory:.0f}% (warning threshold {thresholds['memory_warning']:.0f}%).",
                value=memory,
                threshold=float(thresholds["memory_warning"]),
                now=now,
            )
            if alert:
                created.append(alert)
        else:
            resolved_alert = _resolve_by_fingerprint(db, f"{device.id}:memory_high", now)
            if resolved_alert:
                resolved.append(resolved_alert)

    delta_map = {d.name: d for d in deltas}
    addressed = {
        address.interface
        for address in (snapshot.addresses or [])
        if address.interface and not address.disabled
    }
    addresses_known = snapshot.addresses is not None
    if thresholds.get("alert_on_interface_down", True):
        for iface in snapshot.interfaces:
            fingerprint = f"{device.id}:interface_down:{iface.name}"
            if iface.disabled or (addresses_known and not _interface_in_use(iface, addressed)):
                resolved_alert = _resolve_by_fingerprint(db, fingerprint, now)
                if resolved_alert:
                    resolved.append(resolved_alert)
                continue
            if not iface.running:
                detail = (
                    "Fiber interface is not running (link down). Check the optical patch and far-end port."
                    if iface.sfp_present
                    else f"Interface {iface.name} ({iface.iface_type}) is not running."
                )
                alert = raise_alert(
                    db,
                    device,
                    rule="interface_down",
                    severity="warning",
                    title=f"Interface {iface.name} is down on {device.name}",
                    message=f"{iface.name}: {detail}",
                    subject=iface.name,
                    now=now,
                )
                if alert:
                    created.append(alert)
            else:
                resolved_alert = _resolve_by_fingerprint(db, f"{device.id}:interface_down:{iface.name}", now)
                if resolved_alert:
                    resolved.append(resolved_alert)

    if thresholds.get("alert_on_fiber_power", True):
        warn_dbm = float(thresholds["fiber_rx_warning_dbm"])
        crit_dbm = float(thresholds["fiber_rx_critical_dbm"])
        for iface in snapshot.interfaces:
            fingerprints = {
                rule: f"{device.id}:{rule}:{iface.name}"
                for rule in ("fiber_rx_loss", "fiber_rx_low", "fiber_tx_fault")
            }
            if not iface.sfp_present or iface.disabled or not iface.running:
                for fingerprint in fingerprints.values():
                    resolved_alert = _resolve_by_fingerprint(db, fingerprint, now)
                    if resolved_alert:
                        resolved.append(resolved_alert)
                continue

            rx = iface.sfp_rx_power
            if iface.sfp_rx_loss:
                alert = raise_alert(
                    db,
                    device,
                    rule="fiber_rx_loss",
                    severity="critical",
                    title=f"Fiber RX loss on {iface.name} ({device.name})",
                    message=(
                        f"No optical signal is received on fiber interface {iface.name}. "
                        "Check the patch cord, connector and far-end port."
                    ),
                    subject=iface.name,
                    now=now,
                )
                if alert:
                    created.append(alert)
            else:
                resolved_alert = _resolve_by_fingerprint(db, fingerprints["fiber_rx_loss"], now)
                if resolved_alert:
                    resolved.append(resolved_alert)

            if rx is not None and not iface.sfp_rx_loss:
                if rx <= crit_dbm:
                    alert = raise_alert(
                        db,
                        device,
                        rule="fiber_rx_low",
                        severity="critical",
                        title=f"Fiber RX power critical on {iface.name} ({device.name})",
                        message=(
                            f"Receive optical power is {rx:.2f} dBm on {iface.name} "
                            f"(critical threshold {crit_dbm:.1f} dBm). Clean or replace the fiber run."
                        ),
                        subject=iface.name,
                        value=rx,
                        threshold=crit_dbm,
                        now=now,
                    )
                    if alert:
                        created.append(alert)
                elif rx <= warn_dbm:
                    alert = raise_alert(
                        db,
                        device,
                        rule="fiber_rx_low",
                        severity="warning",
                        title=f"Fiber RX power low on {iface.name} ({device.name})",
                        message=(
                            f"Receive optical power is {rx:.2f} dBm on {iface.name} "
                            f"(warning threshold {warn_dbm:.1f} dBm). Inspect connectors and splice loss."
                        ),
                        subject=iface.name,
                        value=rx,
                        threshold=warn_dbm,
                        now=now,
                    )
                    if alert:
                        created.append(alert)
                else:
                    resolved_alert = _resolve_by_fingerprint(db, fingerprints["fiber_rx_low"], now)
                    if resolved_alert:
                        resolved.append(resolved_alert)
            else:
                resolved_alert = _resolve_by_fingerprint(db, fingerprints["fiber_rx_low"], now)
                if resolved_alert:
                    resolved.append(resolved_alert)

            if iface.sfp_tx_fault:
                alert = raise_alert(
                    db,
                    device,
                    rule="fiber_tx_fault",
                    severity="critical",
                    title=f"Fiber TX fault on {iface.name} ({device.name})",
                    message=f"The SFP on {iface.name} reports a transmit fault. Replace the module or check TX disable.",
                    subject=iface.name,
                    now=now,
                )
                if alert:
                    created.append(alert)
            else:
                resolved_alert = _resolve_by_fingerprint(db, fingerprints["fiber_tx_fault"], now)
                if resolved_alert:
                    resolved.append(resolved_alert)

    if thresholds.get("alert_on_interface_errors", True):
        for delta in deltas:
            fingerprint = f"{device.id}:interface_errors:{delta.name}"
            total = delta.error_delta + delta.drop_delta
            if total > 0:
                alert = raise_alert(
                    db,
                    device,
                    rule="interface_errors",
                    severity="warning",
                    title=f"Interface errors on {delta.name} ({device.name})",
                    message=(
                        f"{delta.error_delta} new errors and {delta.drop_delta} new drops on interface "
                        f"{delta.name} since the previous poll."
                    ),
                    subject=delta.name,
                    value=float(total),
                    now=now,
                )
                if alert:
                    created.append(alert)
            else:
                resolved_alert = _resolve_by_fingerprint(db, fingerprint, now)
                if resolved_alert:
                    resolved.append(resolved_alert)

    snapshot_names = {iface.name for iface in snapshot.interfaces}
    for fingerprint, alert in _active_state_alerts(db, device.id):
        if alert.rule in (
            "interface_down",
            "interface_errors",
            "fiber_rx_loss",
            "fiber_rx_low",
            "fiber_tx_fault",
        ):
            parts = fingerprint.split(":", 2)
            subject = parts[2] if len(parts) > 2 else ""
            if subject not in snapshot_names:
                resolve_alert(db, alert, now)
                resolved.append(alert)

    return _result(created, resolved)


def _active_state_alerts(db: Session, device_id: int) -> list[tuple[str, Alert]]:
    rows = (
        db.query(Alert)
        .filter(Alert.device_id == device_id, Alert.status.in_(ACTIVE_ALERT_STATUSES))
        .all()
    )
    return [(row.fingerprint, row) for row in rows]


def _result(created: list[Alert], resolved: list[Alert]) -> dict:
    return {
        "created": [_alert_item(a) for a in created],
        "resolved": [_alert_item(a) for a in resolved],
    }


def _alert_item(alert: Alert) -> dict:
    parts = alert.fingerprint.split(":", 2)
    return {
        "id": alert.id,
        "title": alert.title,
        "severity": alert.severity,
        "rule": alert.rule,
        "subject": parts[2] if len(parts) > 2 else "",
    }
