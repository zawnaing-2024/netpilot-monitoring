import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger

from ..config import settings
from ..database import SessionLocal
from ..models import (
    Alert,
    AppTrafficSample,
    Device,
    DeviceLog,
    DeviceMetric,
    Incident,
    InterfaceMetric,
    InterfaceTraffic15m,
    InterfaceTrafficHour,
    MaintenanceWindow,
    OpticsMetric,
    Site,
    TraceRun,
    utcnow,
)
from ..settings_service import get_reports
from . import app_traffic, backups, bandwidth_reports, reports, topology, upstream_monitor
from .collector import poll_device
from .mikrotik.base import MikrotikError
from .traffic_rollup import (
    backfill_interface_15m,
    backfill_interface_hourly,
    rollup_interface_15m,
)

_executor = ThreadPoolExecutor(max_workers=settings.max_poll_workers, thread_name_prefix="netpilot-poll")
_upstream_executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="netpilot-upstream")
_app_traffic_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="netpilot-app-traffic")
_backup_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="netpilot-backup")
_topology_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="netpilot-topology")
_inflight: set[int] = set()
_upstream_inflight: set[int] = set()
_app_traffic_inflight: set[int] = set()
_backup_inflight: set[int] = set()
_topology_inflight: set[int] = set()
_upstream_last_run: dict[int, float] = {}
_app_traffic_last_run: dict[int, float] = {}
_lock = threading.Lock()
_scheduler: BackgroundScheduler | None = None


def _due_device_ids() -> list[int]:
    db = SessionLocal()
    try:
        now = utcnow()
        due: list[int] = []
        for device in db.query(Device).filter(Device.enabled.is_(True)).all():
            if device.last_polled_at is None:
                due.append(device.id)
            elif (now - device.last_polled_at).total_seconds() >= device.poll_interval_seconds:
                due.append(device.id)
        return due
    finally:
        db.close()


def _poll(device_id: int) -> None:
    db = SessionLocal()
    try:
        device = db.get(Device, device_id)
        if device is None or not device.enabled:
            return
        result = poll_device(db, device)
        if not result.get("ok"):
            print(f"[poll] {device.name} failed: {result.get('error')}")
    except Exception as exc:  # pragma: no cover - defensive logging for background work
        print(f"[poll] device {device_id} crashed: {exc}")
        db.rollback()
    finally:
        db.close()
        with _lock:
            _inflight.discard(device_id)


def trigger_poll(device_id: int) -> bool:
    with _lock:
        if device_id in _inflight:
            return False
        _inflight.add(device_id)
    _executor.submit(_poll, device_id)
    return True


def _due_upstream_ids() -> list[int]:
    db = SessionLocal()
    try:
        now = time.monotonic()
        due: list[int] = []
        devices = (
            db.query(Device)
            .filter(Device.enabled.is_(True), Device.status == "online")
            .all()
        )
        for device in devices:
            config = upstream_monitor.config_values(upstream_monitor.get_config(db, device.id))
            if not config["enabled"]:
                continue
            last = _upstream_last_run.get(device.id)
            if last is None or now - last >= max(int(config["interval_seconds"]), 15):
                due.append(device.id)
        return due
    finally:
        db.close()


def _check_upstream(device_id: int) -> None:
    db = SessionLocal()
    try:
        device = db.get(Device, device_id)
        if device is None or not device.enabled or device.status != "online":
            return
        result = upstream_monitor.check_device(
            db,
            device,
            upstream_monitor.get_config(db, device.id),
        )
        if result.get("ok") and result.get("skipped") not in (None, "disabled", "no_targets"):
            print(f"[upstream] {device.name}: {len(result.get('targets', []))} probes")
    except Exception as exc:  # pragma: no cover - keep the scheduler healthy
        print(f"[upstream] device {device_id} crashed: {exc}")
        db.rollback()
    finally:
        db.close()
        with _lock:
            _upstream_inflight.discard(device_id)


def trigger_upstream_check(device_id: int) -> bool:
    with _lock:
        if device_id in _upstream_inflight:
            return False
        _upstream_inflight.add(device_id)
    _upstream_executor.submit(_check_upstream, device_id)
    return True


def _upstream_tick() -> None:
    now = time.monotonic()
    for device_id in _due_upstream_ids():
        with _lock:
            if device_id in _upstream_inflight:
                continue
            _upstream_last_run[device_id] = now
        trigger_upstream_check(device_id)


def _tick() -> None:
    for device_id in _due_device_ids():
        trigger_poll(device_id)
    _app_traffic_tick()


def _due_app_traffic_ids() -> list[int]:
    db = SessionLocal()
    try:
        now = time.monotonic()
        interval = app_traffic.APP_TRAFFIC_INTERVAL.total_seconds()
        due: list[int] = []
        devices = (
            db.query(Device)
            .filter(Device.enabled.is_(True), Device.status == "online")
            .all()
        )
        for device in devices:
            last = _app_traffic_last_run.get(device.id)
            if last is None or now - last >= interval:
                due.append(device.id)
        return due
    finally:
        db.close()


def _sample_app_traffic(device_id: int) -> None:
    db = SessionLocal()
    try:
        device = db.get(Device, device_id)
        if device is None or not device.enabled or device.status != "online":
            return
        previous = device.app_traffic_status or ""
        result = app_traffic.sample_device(db, device)
        status = "ok" if result.get("ok") else (result.get("skipped") or "error")
        device.app_traffic_status = status
        device.app_traffic_status_at = utcnow()
        db.commit()
        if result.get("ok"):
            print(f"[app-traffic] {device.name}: {result.get('rows')} flows on {result.get('interface')}")
        elif result.get("error"):
            if status != previous:
                print(f"[app-traffic] {device.name} failed: {result.get('error')}")
        elif status != previous:
            print(f"[app-traffic] {device.name} skipped: {status}")
    except Exception as exc:  # pragma: no cover - keep the scheduler healthy
        print(f"[app-traffic] device {device_id} crashed: {exc}")
        db.rollback()
    finally:
        db.close()
        with _lock:
            _app_traffic_inflight.discard(device_id)


def trigger_app_traffic_sample(device_id: int) -> bool:
    with _lock:
        if device_id in _app_traffic_inflight:
            return False
        _app_traffic_inflight.add(device_id)
    _app_traffic_executor.submit(_sample_app_traffic, device_id)
    return True


def _app_traffic_tick() -> None:
    now = time.monotonic()
    for device_id in _due_app_traffic_ids():
        with _lock:
            if device_id in _app_traffic_inflight:
                continue
            _app_traffic_last_run[device_id] = now
        trigger_app_traffic_sample(device_id)


def _run_backup(device_id: int) -> None:
    db = SessionLocal()
    try:
        device = db.get(Device, device_id)
        if device is None or not device.enabled or not device.backup_enabled:
            return
        record = backups.run_backup(db, device, trigger="scheduled")
        print(f"[backup] {device.name}: {record.size_bytes} bytes stored")
    except MikrotikError as exc:
        print(f"[backup] device {device_id} failed: {exc.message}")
    except Exception as exc:  # pragma: no cover - keep the scheduler healthy
        print(f"[backup] device {device_id} failed: {exc}")
        db.rollback()
    finally:
        with _lock:
            _backup_inflight.discard(device_id)
        db.close()


def trigger_backup(device_id: int) -> bool:
    with _lock:
        if device_id in _backup_inflight:
            return False
        _backup_inflight.add(device_id)
    _backup_executor.submit(_run_backup, device_id)
    return True


def _backup_tick() -> None:
    db = SessionLocal()
    try:
        due = [
            device.id
            for device in db.query(Device).filter(Device.enabled.is_(True)).all()
            if backups.backup_due(device)
        ]
    finally:
        db.close()
    for device_id in due:
        trigger_backup(device_id)


def _discover_site_topology(site_id: int) -> None:
    db = SessionLocal()
    try:
        site = db.get(Site, site_id)
        if site is None:
            return
        result = topology.discover_site(db, site, online_only=True)
        scanned = [entry for entry in result.get("devices", []) if entry.get("ok")]
        if scanned:
            print(f"[topology] {site.name}: {len(scanned)} router(s) scanned")
    except Exception as exc:  # pragma: no cover - keep the scheduler healthy
        print(f"[topology] site {site_id} crashed: {exc}")
        db.rollback()
    finally:
        db.close()
        with _lock:
            _topology_inflight.discard(site_id)


def _topology_tick() -> None:
    db = SessionLocal()
    try:
        site_ids = [row[0] for row in db.query(Site.id).all()]
    finally:
        db.close()
    for site_id in site_ids:
        with _lock:
            if site_id in _topology_inflight:
                continue
            _topology_inflight.add(site_id)
        _topology_executor.submit(_discover_site_topology, site_id)


def _report_tick() -> None:
    db = SessionLocal()
    try:
        result = reports.maybe_send_scheduled_report(db)
        if result.get("sent"):
            print(f"[reports] scheduled report sent for {result.get('start')} ({result.get('days')}d)")
    except Exception as exc:  # pragma: no cover - keep the scheduler healthy
        print(f"[reports] scheduled report failed: {exc}")
        db.rollback()
    finally:
        db.close()


def _bandwidth_report(window_minutes: int) -> None:
    db = SessionLocal()
    try:
        cfg = get_reports(db)
        if not cfg.get("bandwidth_telegram"):
            return
        if window_minutes == 30 and not cfg.get("bandwidth_half_hourly", True):
            return
        if window_minutes == 60 and not cfg.get("bandwidth_hourly", True):
            return
        result = bandwidth_reports.send_telegram_reports(db, window_minutes)
        if result.get("sent"):
            print(
                f"[bandwidth-report] {window_minutes}m snapshot sent "
                f"({result['sent']} message(s), {result.get('routers')} routers)"
            )
    except Exception as exc:  # pragma: no cover - keep the scheduler healthy
        print(f"[bandwidth-report] failed: {exc}")
        db.rollback()
    finally:
        db.close()


PRUNE_BATCH = 5000


def _traffic_15m_tick() -> None:
    try:
        rollup_interface_15m()
    except Exception as exc:  # pragma: no cover - keep the scheduler healthy
        print(f"[traffic] 15-minute tick failed: {exc}")


def _traffic_backfill() -> None:
    backfill_interface_hourly()
    backfill_interface_15m()


def _prune(db, model, condition) -> int:
    """Delete in small committed batches so SQLite's write lock is released between chunks."""
    total = 0
    while True:
        ids = [row[0] for row in db.query(model.id).filter(condition).limit(PRUNE_BATCH).all()]
        if not ids:
            return total
        db.query(model).filter(model.id.in_(ids)).delete(synchronize_session=False)
        db.commit()
        total += len(ids)


def _maintenance() -> None:
    db = SessionLocal()
    try:
        now = utcnow()
        _prune(db, DeviceMetric, DeviceMetric.ts < now - timedelta(days=7))
        _prune(db, InterfaceMetric, InterfaceMetric.ts < now - timedelta(days=7))
        _prune(db, InterfaceTrafficHour, InterfaceTrafficHour.hour_ts < now - timedelta(days=400))
        _prune(db, InterfaceTraffic15m, InterfaceTraffic15m.slot_ts < now - timedelta(days=90))
        _prune(db, OpticsMetric, OpticsMetric.ts < now - timedelta(days=400))
        _prune(db, AppTrafficSample, AppTrafficSample.ts < now - timedelta(days=app_traffic.APP_TRAFFIC_RETENTION_DAYS))
        _prune(db, DeviceLog, DeviceLog.received_at < now - timedelta(days=7))
        _prune(db, Alert, (Alert.status == "resolved") & (Alert.resolved_at < now - timedelta(days=30)))
        _prune(db, Incident, (Incident.status == "resolved") & (Incident.resolved_at < now - timedelta(days=30)))
        _prune(db, MaintenanceWindow, MaintenanceWindow.ends_at < now - timedelta(days=90))
        _prune(db, TraceRun, TraceRun.created_at < now - timedelta(days=30))
        upstream_monitor.cleanup(db)
        db.commit()
    except Exception as exc:  # pragma: no cover
        print(f"[maintenance] failed: {exc}")
        db.rollback()
    finally:
        db.close()


def start_scheduler() -> None:
    global _scheduler
    if _scheduler is not None:
        return
    _scheduler = BackgroundScheduler(timezone="UTC")
    _scheduler.add_job(
        _tick,
        "interval",
        seconds=max(settings.poll_tick_seconds, 5),
        id="poll-tick",
        max_instances=1,
        coalesce=True,
    )
    _scheduler.add_job(
        _upstream_tick,
        "interval",
        seconds=max(settings.poll_tick_seconds, 10),
        id="upstream-tick",
        max_instances=1,
        coalesce=True,
    )
    _scheduler.add_job(_maintenance, "interval", hours=1, id="maintenance", max_instances=1, coalesce=True)
    _scheduler.add_job(_report_tick, "interval", minutes=10, id="report-tick", max_instances=1, coalesce=True)
    _scheduler.add_job(
        _bandwidth_report,
        CronTrigger(minute=0),
        args=[30],
        id="bandwidth-report-30m",
        max_instances=1,
        coalesce=True,
    )
    _scheduler.add_job(
        _bandwidth_report,
        CronTrigger(minute=30),
        args=[60],
        id="bandwidth-report-1h",
        max_instances=1,
        coalesce=True,
    )
    _scheduler.add_job(
        _traffic_15m_tick,
        CronTrigger(minute="0,15,30,45"),
        id="traffic-15m-rollup",
        max_instances=1,
        coalesce=True,
    )
    _scheduler.add_job(_backup_tick, "interval", minutes=1, id="backup-tick", max_instances=1, coalesce=True)
    _scheduler.add_job(
        _topology_tick,
        "interval",
        minutes=topology.AUTO_DISCOVERY_MINUTES,
        id="topology-tick",
        max_instances=1,
        coalesce=True,
    )
    _scheduler.start()
    threading.Thread(target=_traffic_backfill, name="traffic-backfill", daemon=True).start()
    print(f"[scheduler] started (tick={settings.poll_tick_seconds}s)")


def stop_scheduler() -> None:
    global _scheduler
    if _scheduler is not None:
        _scheduler.shutdown(wait=False)
        _scheduler = None
    _executor.shutdown(wait=False)
    _upstream_executor.shutdown(wait=False)
    _app_traffic_executor.shutdown(wait=False)
    _backup_executor.shutdown(wait=False)
    _topology_executor.shutdown(wait=False)
