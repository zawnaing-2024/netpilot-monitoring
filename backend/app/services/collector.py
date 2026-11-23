import json
import time
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from ..models import (
    Device,
    DeviceLog,
    DeviceMetric,
    Interface,
    InterfaceMetric,
    InterfaceTrafficHour,
    NatRule,
    OpticsMetric,
    RouterAddress,
    utcnow,
)
from ..security import decrypt_secret
from ..settings_service import get_thresholds
from .alerts import InterfaceDelta, evaluate
from .mikrotik.base import Credentials, MikrotikError, summarize_routes
from .mikrotik.factory import connector_for
from .notifications import queue_alert_events

OPTICS_SAMPLE_INTERVAL = timedelta(minutes=2)
ROUTE_SUMMARY_INTERVAL = timedelta(minutes=5)
NAT_MAX_RULES = 2000
_optics_last_sample: dict[tuple[int, str], datetime] = {}
_route_summary_last: dict[int, datetime] = {}


def credentials_from_device(device: Device, password: str | None = None) -> Credentials:
    stored = decrypt_secret(device.password_enc) if device.password_enc else ""
    return Credentials(
        host=device.host,
        username=device.username,
        password=stored or (password or ""),
        protocol=device.protocol,
        port=device.port,
        verify_tls=device.verify_tls,
    )


def connector_for_credentials(creds: Credentials):
    return connector_for(creds)


def test_credentials(creds: Credentials) -> dict:
    try:
        return connector_for(creds).test()
    except MikrotikError as exc:
        return {"ok": False, "error": exc.message, "auth_failed": exc.auth_failed}


def poll_device(db: Session, device: Device) -> dict:
    started = time.perf_counter()
    now = utcnow()
    thresholds = get_thresholds(db)
    try:
        connector = connector_for(credentials_from_device(device))
        snapshot = connector.collect()
    except MikrotikError as exc:
        return _handle_failure(db, device, exc, now, started, thresholds)
    except Exception as exc:  # keep the poller alive on unexpected connector errors
        return _handle_failure(db, device, MikrotikError(str(exc)), now, started, thresholds)

    duration_ms = round((time.perf_counter() - started) * 1000)
    device.status = "online"
    device.consecutive_failures = 0
    device.last_error = ""
    device.last_seen_at = now
    device.last_polled_at = now
    device.last_poll_duration_ms = duration_ms
    if snapshot.identity:
        device.identity = snapshot.identity
    if snapshot.board_name:
        device.board_name = snapshot.board_name
    if snapshot.model:
        device.model = snapshot.model
    if snapshot.serial_number:
        device.serial_number = snapshot.serial_number
    if snapshot.routeros_version:
        device.routeros_version = snapshot.routeros_version
    device.uptime_seconds = snapshot.uptime_seconds
    device.cpu_load = snapshot.cpu_load
    device.memory_used_pct = snapshot.memory_used_pct
    device.total_memory = snapshot.total_memory
    device.free_memory = snapshot.free_memory
    device.temperature = snapshot.temperature

    db.add(
        DeviceMetric(
            device_id=device.id,
            ts=now,
            cpu_load=snapshot.cpu_load,
            memory_used_pct=snapshot.memory_used_pct,
            uptime_seconds=snapshot.uptime_seconds,
            temperature=snapshot.temperature,
        )
    )

    existing = {row.name: row for row in db.query(Interface).filter(Interface.device_id == device.id).all()}
    deltas: list[InterfaceDelta] = []
    hour_samples: list[tuple[str, float, float]] = []
    for snap in snapshot.interfaces:
        iface = existing.get(snap.name)
        is_new = iface is None
        if is_new:
            iface = Interface(device_id=device.id, name=snap.name)
            db.add(iface)
            existing[snap.name] = iface

        rx_bps = tx_bps = 0.0
        error_delta = drop_delta = 0
        if not is_new:
            elapsed = max((now - iface.last_seen_at).total_seconds(), 0.001)
            if snap.rx_bytes >= iface.rx_bytes:
                rx_bps = round((snap.rx_bytes - iface.rx_bytes) * 8 / elapsed, 1)
            if snap.tx_bytes >= iface.tx_bytes:
                tx_bps = round((snap.tx_bytes - iface.tx_bytes) * 8 / elapsed, 1)
            previous_errors = iface.rx_errors + iface.tx_errors
            previous_drops = iface.rx_drops + iface.tx_drops
            current_errors = snap.rx_errors + snap.tx_errors
            current_drops = snap.rx_drops + snap.tx_drops
            if current_errors >= previous_errors:
                error_delta = current_errors - previous_errors
            if current_drops >= previous_drops:
                drop_delta = current_drops - previous_drops

        iface.routeros_id = snap.routeros_id
        iface.iface_type = snap.iface_type
        iface.mac_address = snap.mac_address
        iface.comment = snap.comment
        iface.running = snap.running
        iface.disabled = snap.disabled
        iface.rx_bytes = snap.rx_bytes
        iface.tx_bytes = snap.tx_bytes
        iface.rx_bps = rx_bps
        iface.tx_bps = tx_bps
        iface.rx_errors = snap.rx_errors
        iface.tx_errors = snap.tx_errors
        iface.rx_drops = snap.rx_drops
        iface.tx_drops = snap.tx_drops
        if snap.speed_bps:
            iface.speed_bps = snap.speed_bps
        if snap.sfp_known:
            iface.sfp_present = snap.sfp_present
            iface.sfp_vendor = snap.sfp_vendor or None
            iface.sfp_part_number = snap.sfp_part_number or None
            iface.sfp_wavelength = snap.sfp_wavelength or None
            iface.sfp_rx_power = snap.sfp_rx_power
            iface.sfp_tx_power = snap.sfp_tx_power
            iface.sfp_temperature = snap.sfp_temperature
            iface.sfp_rx_loss = snap.sfp_rx_loss
            iface.sfp_tx_fault = snap.sfp_tx_fault
            if snap.sfp_present:
                _store_optics_sample(db, device.id, snap, now)
        iface.last_seen_at = now

        db.add(
            InterfaceMetric(
                device_id=device.id,
                interface_name=snap.name,
                ts=now,
                rx_bps=rx_bps,
                tx_bps=tx_bps,
                rx_bytes=snap.rx_bytes,
                tx_bytes=snap.tx_bytes,
                rx_errors=snap.rx_errors,
                tx_errors=snap.tx_errors,
                rx_drops=snap.rx_drops,
                tx_drops=snap.tx_drops,
            )
        )
        deltas.append(
            InterfaceDelta(
                name=snap.name,
                rx_bps=rx_bps,
                tx_bps=tx_bps,
                error_delta=error_delta,
                drop_delta=drop_delta,
            )
        )
        if not is_new:
            hour_samples.append((snap.name, rx_bps, tx_bps))

    _update_traffic_hourly(db, device.id, hour_samples, now)
    if snapshot.addresses is not None:
        _sync_addresses(db, device.id, snapshot.addresses, now)
    if snapshot.nat_rules is not None:
        _sync_nat_rules(db, device.id, snapshot.nat_rules, now)
    new_logs = _store_logs(db, device, snapshot.logs, now)
    alert_result = evaluate(db, device, snapshot, deltas, reachable=True, now=now)
    db.commit()

    # Route summary needs another router HTTP round trip, so fetch it after the
    # commit; holding SQLite's write lock across that call starves other writers.
    _refresh_route_summary(db, device, connector, now)
    db.commit()

    queue_alert_events(alert_result.get("created", []), alert_result.get("resolved", []))

    return {
        "ok": True,
        "duration_ms": duration_ms,
        "interfaces": len(snapshot.interfaces),
        "addresses": len(snapshot.addresses or []),
        "new_logs": new_logs,
        "alerts": alert_result,
    }


def _sync_addresses(db: Session, device_id: int, rows, now: datetime) -> None:
    existing = {
        (row.address, row.interface): row
        for row in db.query(RouterAddress).filter(RouterAddress.device_id == device_id).all()
    }
    seen: set[tuple[str, str]] = set()
    for snap in rows:
        key = (snap.address, snap.interface)
        seen.add(key)
        row = existing.get(key)
        if row is None:
            db.add(
                RouterAddress(
                    device_id=device_id,
                    address=snap.address,
                    network=snap.network,
                    interface=snap.interface,
                    dynamic=snap.dynamic,
                    disabled=snap.disabled,
                    comment=snap.comment,
                    last_seen_at=now,
                )
            )
            continue
        row.network = snap.network
        row.dynamic = snap.dynamic
        row.disabled = snap.disabled
        row.comment = snap.comment
        row.last_seen_at = now
    for key, row in existing.items():
        if key not in seen:
            db.delete(row)


def _sync_nat_rules(db: Session, device_id: int, rules, now: datetime) -> None:
    existing = {
        row.routeros_id: row
        for row in db.query(NatRule).filter(NatRule.device_id == device_id).all()
    }
    seen: set[str] = set()
    for snap in rules[:NAT_MAX_RULES]:
        key = snap.routeros_id or f"idx-{snap.order_index}"
        seen.add(key)
        row = existing.get(key)
        if row is None:
            row = NatRule(device_id=device_id, routeros_id=key)
            db.add(row)
        row.chain = snap.chain
        row.action = snap.action
        row.protocol = snap.protocol
        row.src_address = snap.src_address
        row.dst_address = snap.dst_address
        row.dst_port = snap.dst_port
        row.in_interface = snap.in_interface
        row.out_interface = snap.out_interface
        row.to_addresses = snap.to_addresses
        row.to_ports = snap.to_ports
        row.comment = snap.comment
        row.disabled = snap.disabled
        row.dynamic = snap.dynamic
        row.packets = snap.packets
        row.bytes = snap.bytes
        row.order_index = snap.order_index
        row.last_seen_at = now
    for key, row in existing.items():
        if key not in seen:
            db.delete(row)


def _refresh_route_summary(db: Session, device: Device, connector, now: datetime) -> None:
    last = _route_summary_last.get(device.id)
    if last is not None and now - last < ROUTE_SUMMARY_INTERVAL:
        return
    _route_summary_last[device.id] = now
    try:
        routes = connector.routing_table()
    except Exception:
        return
    device.route_summary_json = json.dumps(summarize_routes(routes))
    device.route_summary_at = now


def _store_optics_sample(db: Session, device_id: int, snap, now: datetime) -> None:
    key = (device_id, snap.name)
    last = _optics_last_sample.get(key)
    if last is not None and now - last < OPTICS_SAMPLE_INTERVAL:
        return
    _optics_last_sample[key] = now
    db.add(
        OpticsMetric(
            device_id=device_id,
            interface_name=snap.name,
            ts=now,
            running=snap.running,
            rx_power=snap.sfp_rx_power,
            tx_power=snap.sfp_tx_power,
            temperature=snap.sfp_temperature,
            rx_loss=snap.sfp_rx_loss,
            tx_fault=snap.sfp_tx_fault,
        )
    )


def _update_traffic_hourly(db: Session, device_id: int, samples: list[tuple[str, float, float]], now: datetime) -> None:
    if not samples:
        return
    hour = now.replace(minute=0, second=0, microsecond=0)
    existing = {
        row.interface_name: row
        for row in db.query(InterfaceTrafficHour)
        .filter(InterfaceTrafficHour.device_id == device_id, InterfaceTrafficHour.hour_ts == hour)
        .all()
    }
    for name, rx_bps, tx_bps in samples:
        row = existing.get(name)
        if row is None:
            row = InterfaceTrafficHour(
                device_id=device_id,
                interface_name=name,
                hour_ts=hour,
                rx_sum=rx_bps,
                tx_sum=tx_bps,
                rx_min=rx_bps,
                rx_max=rx_bps,
                tx_min=tx_bps,
                tx_max=tx_bps,
                samples=1,
            )
            db.add(row)
            existing[name] = row
            continue
        row.rx_sum += rx_bps
        row.tx_sum += tx_bps
        row.rx_min = min(row.rx_min, rx_bps)
        row.rx_max = max(row.rx_max, rx_bps)
        row.tx_min = min(row.tx_min, tx_bps)
        row.tx_max = max(row.tx_max, tx_bps)
        row.samples += 1


def _handle_failure(db: Session, device: Device, error: MikrotikError, now, started, thresholds) -> dict:
    duration_ms = round((time.perf_counter() - started) * 1000)
    device.consecutive_failures += 1
    device.last_polled_at = now
    device.last_poll_duration_ms = duration_ms
    device.last_error = error.message

    offline_after = int(thresholds.get("offline_after_failures", 2))
    offline = error.auth_failed or device.consecutive_failures >= offline_after
    if offline:
        device.status = "offline"

    if offline:
        alert_result = evaluate(
            db,
            device,
            None,
            [],
            reachable=False,
            error=error.message,
            now=now,
        )
    else:
        alert_result = {"created": [], "resolved": []}

    db.commit()
    queue_alert_events(alert_result.get("created", []), alert_result.get("resolved", []))
    return {
        "ok": False,
        "error": error.message,
        "auth_failed": error.auth_failed,
        "status": device.status,
        "duration_ms": duration_ms,
        "alerts": alert_result,
    }


def _store_logs(db: Session, device: Device, logs, now) -> int:
    if not logs:
        return 0
    rows = [
        {
            "device_id": device.id,
            "ts_raw": entry.ts_raw,
            "topic": entry.topic,
            "message": entry.message,
            "severity": entry.severity,
            "received_at": now,
        }
        for entry in logs
    ]
    if db.bind is not None and db.bind.dialect.name == "sqlite":
        from sqlalchemy.dialects.sqlite import insert as sqlite_insert

        stmt = (
            sqlite_insert(DeviceLog)
            .values(rows)
            .on_conflict_do_nothing(index_elements=["device_id", "ts_raw", "message"])
        )
        result = db.execute(stmt)
        return result.rowcount or 0

    cutoff = now - timedelta(days=1)
    existing = {
        (row.ts_raw, row.message)
        for row in db.query(DeviceLog.ts_raw, DeviceLog.message)
        .filter(DeviceLog.device_id == device.id, DeviceLog.received_at >= cutoff)
        .all()
    }
    inserted = 0
    for entry in logs:
        key = (entry.ts_raw, entry.message)
        if key in existing:
            continue
        existing.add(key)
        db.add(
            DeviceLog(
                device_id=device.id,
                ts_raw=entry.ts_raw,
                topic=entry.topic,
                message=entry.message,
                severity=entry.severity,
                received_at=now,
            )
        )
        inserted += 1
    return inserted
