import json
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import Integer, func
from sqlalchemy.orm import Session, joinedload

from ..database import get_db
from ..deps import get_current_user, require_admin, require_devices_manage
from ..models import (
    Alert,
    ConfigBackup,
    Device,
    DeviceLog,
    DeviceMetric,
    Interface,
    InterfaceMetric,
    InterfaceTrafficHour,
    NatRule,
    OpticsMetric,
    RouterAddress,
    Site,
    utcnow,
)
from ..schemas import (
    BackupScheduleUpdate,
    DeviceCreate,
    DeviceTestRequest,
    DeviceUpdate,
    UpstreamFeedback,
    UpstreamLinksUpdate,
    UpstreamMonitorUpdate,
)
from ..security import encrypt_secret
from ..serializers import (
    address_dict,
    config_backup_dict,
    device_dict,
    interface_dict,
    iso,
    log_dict,
    nat_rule_dict,
    route_dict,
)
from ..services import availability, backups, route_cache, upstream, upstream_monitor
from ..services.collector import connector_for, credentials_from_device, poll_device, test_credentials
from ..services.mikrotik.base import Credentials, MikrotikError
from ..services.scheduler import trigger_poll
from ..services.traffic import (
    TRAFFIC_MAX_DAYS,
    TRAFFIC_RAW_DAYS,
    as_utc_naive,
    traffic_bucket_seconds,
    traffic_rate,
    traffic_totals,
)

router = APIRouter(prefix="/api/devices", tags=["devices"], dependencies=[Depends(get_current_user)])

ROUTE_MAX_ROWS = 2000


def _get_device(db: Session, device_id: int) -> Device:
    device = (
        db.query(Device)
        .options(joinedload(Device.site))
        .filter(Device.id == device_id)
        .first()
    )
    if device is None:
        raise HTTPException(status_code=404, detail="Device not found")
    return device


def _open_alert_counts(db: Session, device_ids: list[int] | None = None) -> dict[int, int]:
    query = db.query(Alert.device_id, func.count(Alert.id)).filter(
        Alert.status.in_(["open", "acknowledged"]),
        Alert.device_id.isnot(None),
    )
    if device_ids is not None:
        query = query.filter(Alert.device_id.in_(device_ids))
    return {device_id: count for device_id, count in query.group_by(Alert.device_id).all()}


@router.get("")
def list_devices(
    site_id: int | None = None,
    status: str | None = None,
    db: Session = Depends(get_db),
):
    query = db.query(Device).options(joinedload(Device.site))
    if site_id:
        query = query.filter(Device.site_id == site_id)
    if status:
        query = query.filter(Device.status == status)
    devices = query.order_by(Device.name).all()
    alert_counts = _open_alert_counts(db)
    return [
        {**device_dict(device), "open_alerts": alert_counts.get(device.id, 0)}
        for device in devices
    ]


@router.post("", status_code=201, dependencies=[Depends(require_devices_manage)])
def create_device(payload: DeviceCreate, db: Session = Depends(get_db)):
    site = db.get(Site, payload.site_id)
    if site is None:
        raise HTTPException(status_code=400, detail="Site not found")
    device = Device(
        site_id=payload.site_id,
        name=payload.name.strip(),
        vendor="mikrotik",
        protocol=payload.protocol,
        host=payload.host.strip(),
        port=payload.port,
        username=payload.username.strip(),
        password_enc=encrypt_secret(payload.password),
        verify_tls=payload.verify_tls,
        enabled=payload.enabled,
        poll_interval_seconds=payload.poll_interval_seconds,
        notes=payload.notes.strip(),
        status="pending",
    )
    db.add(device)
    db.commit()
    db.refresh(device)
    if device.enabled:
        trigger_poll(device.id)
    return device_dict(device, include_secret=True)


@router.post("/test", dependencies=[Depends(require_devices_manage)])
def test_device(payload: DeviceTestRequest):
    creds = Credentials(
        host=payload.host.strip(),
        username=payload.username.strip(),
        password=payload.password,
        protocol=payload.protocol,
        port=payload.port,
        verify_tls=payload.verify_tls,
    )
    return test_credentials(creds)


@router.get("/upstream/daily")
def fleet_upstream_daily(
    start: datetime | None = Query(default=None),
    end: datetime | None = Query(default=None),
    site_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
):
    now = utcnow()
    end_dt = as_utc_naive(end) if end else now
    start_dt = as_utc_naive(start) if start else end_dt - timedelta(days=1)
    window = end_dt - start_dt
    if window <= timedelta(0):
        raise HTTPException(status_code=422, detail="End must be after start")
    if window > timedelta(days=31):
        raise HTTPException(status_code=422, detail="Daily view is limited to 31 days")
    return upstream_monitor.fleet_daily(db, start_dt, end_dt, site_id=site_id)


def _nat_summary(rules: list[NatRule]) -> dict:
    actions: dict[str, int] = {}
    chains: dict[str, int] = {}
    for rule in rules:
        action = rule.action or "other"
        actions[action] = actions.get(action, 0) + 1
        chain = rule.chain or "other"
        chains[chain] = chains.get(chain, 0) + 1
    return {
        "total": len(rules),
        "enabled": sum(1 for rule in rules if not rule.disabled),
        "disabled": sum(1 for rule in rules if rule.disabled),
        "dynamic": sum(1 for rule in rules if rule.dynamic),
        "packets": sum(rule.packets for rule in rules),
        "bytes": sum(rule.bytes for rule in rules),
        "actions": actions,
        "chains": chains,
    }


def _interface_summary(interfaces: list[Interface]) -> dict:
    up = sum(1 for iface in interfaces if iface.running and not iface.disabled)
    disabled = sum(1 for iface in interfaces if iface.disabled)
    return {
        "total": len(interfaces),
        "up": up,
        "down": len(interfaces) - up - disabled,
        "disabled": disabled,
        "fiber": sum(1 for iface in interfaces if iface.sfp_present),
        "errors": sum(iface.rx_errors + iface.tx_errors for iface in interfaces),
        "drops": sum(iface.rx_drops + iface.tx_drops for iface in interfaces),
    }


def _route_summary(device: Device) -> dict:
    try:
        data = json.loads(device.route_summary_json or "{}")
    except ValueError:
        data = {}
    return data if isinstance(data, dict) else {}


@router.get("/network/overview")
def fleet_network_overview(site_id: int | None = Query(default=None), db: Session = Depends(get_db)):
    query = db.query(Device).options(joinedload(Device.site)).order_by(Device.name)
    if site_id is not None:
        query = query.filter(Device.site_id == site_id)
    devices = query.all()
    device_ids = [device.id for device in devices]

    nat_rules: dict[int, list[NatRule]] = {device_id: [] for device_id in device_ids}
    interfaces: dict[int, list[Interface]] = {device_id: [] for device_id in device_ids}
    if device_ids:
        for rule in (
            db.query(NatRule)
            .filter(NatRule.device_id.in_(device_ids))
            .order_by(NatRule.order_index)
            .all()
        ):
            nat_rules.setdefault(rule.device_id, []).append(rule)
        for iface in db.query(Interface).filter(Interface.device_id.in_(device_ids)).all():
            interfaces.setdefault(iface.device_id, []).append(iface)

    rows = []
    totals = {
        "devices": len(devices),
        "nat_rules": 0,
        "nat_enabled": 0,
        "nat_packets": 0,
        "nat_bytes": 0,
        "routes": 0,
        "routes_active": 0,
        "interfaces": 0,
        "interfaces_up": 0,
        "interfaces_down": 0,
        "interfaces_fiber": 0,
    }
    nat_actions: dict[str, int] = {}
    route_protocols: dict[str, int] = {}
    for device in devices:
        nat = _nat_summary(nat_rules.get(device.id, []))
        route = _route_summary(device)
        iface = _interface_summary(interfaces.get(device.id, []))
        totals["nat_rules"] += nat["total"]
        totals["nat_enabled"] += nat["enabled"]
        totals["nat_packets"] += nat["packets"]
        totals["nat_bytes"] += nat["bytes"]
        totals["routes"] += int(route.get("total") or 0)
        totals["routes_active"] += int(route.get("active") or 0)
        totals["interfaces"] += iface["total"]
        totals["interfaces_up"] += iface["up"]
        totals["interfaces_down"] += iface["down"]
        totals["interfaces_fiber"] += iface["fiber"]
        for action, count in nat["actions"].items():
            nat_actions[action] = nat_actions.get(action, 0) + count
        for protocol, count in (route.get("protocols") or {}).items():
            route_protocols[protocol] = route_protocols.get(protocol, 0) + int(count or 0)
        rows.append(
            {
                "device_id": device.id,
                "name": device.name,
                "site_name": device.site.name if device.site else None,
                "status": device.status,
                "nat": nat,
                "routes": route,
                "route_summary_at": iso(device.route_summary_at),
                "interfaces": iface,
            }
        )

    totals["nat_actions"] = nat_actions
    totals["route_protocols"] = route_protocols
    return {
        "generated_at": iso(utcnow()),
        "totals": totals,
        "devices": rows,
    }


@router.get("/{device_id}/nat")
def device_nat_rules(device_id: int, db: Session = Depends(get_db)):
    device = _get_device(db, device_id)
    rules = (
        db.query(NatRule)
        .filter(NatRule.device_id == device.id)
        .order_by(NatRule.order_index, NatRule.id)
        .all()
    )
    return {
        "device_id": device.id,
        "device_name": device.name,
        "rules": [nat_rule_dict(rule) for rule in rules],
        "summary": _nat_summary(rules),
        "synced_at": iso(max((rule.last_seen_at for rule in rules), default=None)),
    }


@router.get("/{device_id}/availability")
def device_availability(device_id: int, db: Session = Depends(get_db)):
    device = _get_device(db, device_id)
    now = utcnow()
    longest = now - timedelta(days=7)
    timestamps: dict[int, list] = {}
    for row_device_id, ts in (
        db.query(DeviceMetric.device_id, DeviceMetric.ts)
        .filter(DeviceMetric.ts >= longest)
        .order_by(DeviceMetric.device_id, DeviceMetric.ts)
        .all()
    ):
        timestamps.setdefault(row_device_id, []).append(ts)
    rows = (
        db.query(DeviceMetric)
        .filter(DeviceMetric.device_id == device.id, DeviceMetric.ts >= longest)
        .order_by(DeviceMetric.ts)
        .all()
    )
    interval = max(int(device.poll_interval_seconds or 60), 15)
    windows = {}
    for label, hours in (("24h", 24), ("7d", 7 * 24)):
        start = now - timedelta(hours=hours)
        span_start = max(start, device.created_at) if device.created_at else start
        stats = availability.device_availability(
            [row for row in rows if row.ts >= span_start],
            interval,
            span_start,
            now,
            timestamps,
            device.id,
        )
        stats["hours"] = hours
        windows[label] = stats
    return {"device_id": device.id, "generated_at": iso(now), "windows": windows}


@router.get("/{device_id}")
def get_device(device_id: int, db: Session = Depends(get_db)):
    device = _get_device(db, device_id)
    interfaces = (
        db.query(Interface)
        .filter(Interface.device_id == device.id)
        .order_by(Interface.name)
        .all()
    )
    data = device_dict(device, include_secret=True)
    data["open_alerts"] = _open_alert_counts(db, [device.id]).get(device.id, 0)
    data["interfaces"] = [interface_dict(iface) for iface in interfaces]
    addresses = (
        db.query(RouterAddress)
        .filter(RouterAddress.device_id == device.id)
        .order_by(RouterAddress.dynamic, RouterAddress.interface, RouterAddress.address)
        .all()
    )
    data["addresses"] = [address_dict(address) for address in addresses]
    return data


@router.get("/{device_id}/routes")
def device_routes(device_id: int, refresh: bool = Query(default=False), db: Session = Depends(get_db)):
    _get_device(db, device_id)
    entry = None if refresh else route_cache.get(device_id)
    if entry is not None:
        return _route_table_payload(entry, cached=True)
    with route_cache.lock_for(device_id):
        entry = None if refresh else route_cache.get(device_id)
        if entry is not None:
            return _route_table_payload(entry, cached=True)
        device = _get_device(db, device_id)
        creds = credentials_from_device(device)
        creds.timeout = 30.0
        try:
            routes = connector_for(creds).routing_table()
        except MikrotikError as exc:
            raise HTTPException(status_code=502, detail=exc.message) from exc
        entry = route_cache.put(
            device_id,
            [route_dict(route) for route in routes[:ROUTE_MAX_ROWS]],
            total=len(routes),
            fetched_at=utcnow(),
        )
        return _route_table_payload(entry, cached=False)


def _route_table_payload(entry: route_cache.CachedRouteTable, *, cached: bool) -> dict:
    return {
        "routes": entry.routes,
        "count": len(entry.routes),
        "total": entry.total,
        "truncated": entry.total > ROUTE_MAX_ROWS,
        "fetched_at": iso(entry.fetched_at),
        "cached": cached,
    }


@router.get("/{device_id}/upstream")
def upstream_detail(
    device_id: int,
    refresh: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    device = _get_device(db, device_id)
    if refresh:
        route_cache.invalidate(device_id)
    return upstream_monitor.payload(db, device, refresh_detection=refresh)


@router.get("/{device_id}/upstream/daily")
def upstream_daily(
    device_id: int,
    start: datetime | None = Query(default=None),
    end: datetime | None = Query(default=None),
    db: Session = Depends(get_db),
):
    _get_device(db, device_id)
    now = utcnow()
    end_dt = as_utc_naive(end) if end else now
    start_dt = as_utc_naive(start) if start else end_dt - timedelta(days=1)
    window = end_dt - start_dt
    if window <= timedelta(0):
        raise HTTPException(status_code=422, detail="End must be after start")
    if window > timedelta(days=31):
        raise HTTPException(status_code=422, detail="Daily view is limited to 31 days")
    return upstream_monitor.daily(db, device_id, start_dt, end_dt)


@router.get("/{device_id}/upstream/history")
def upstream_history(
    device_id: int,
    start: datetime | None = Query(default=None),
    end: datetime | None = Query(default=None),
    hours: int = Query(default=6, ge=1, le=744),
    db: Session = Depends(get_db),
):
    _get_device(db, device_id)
    now = utcnow()
    end_dt = as_utc_naive(end) if end else now
    start_dt = as_utc_naive(start) if start else end_dt - timedelta(hours=hours)
    window = end_dt - start_dt
    if window <= timedelta(0):
        raise HTTPException(status_code=422, detail="End must be after start")
    if window > timedelta(days=upstream_monitor.HISTORY_MAX_DAYS):
        raise HTTPException(
            status_code=422,
            detail=f"Probe history is limited to {upstream_monitor.HISTORY_MAX_DAYS} days",
        )
    return upstream_monitor.history(db, device_id, start_dt, end_dt)


@router.put("/{device_id}/upstream/config", dependencies=[Depends(require_admin)])
def update_upstream_config(
    device_id: int,
    payload: UpstreamMonitorUpdate,
    db: Session = Depends(get_db),
):
    device = _get_device(db, device_id)
    if not upstream_monitor.interface_exists(db, device.id, payload.upstream_interface):
        raise HTTPException(status_code=422, detail="Selected upstream interface was not found on this device")
    upstream_monitor.save_config(db, device, payload.model_dump())
    return upstream_monitor.payload(db, device)


@router.put("/{device_id}/upstream/links", dependencies=[Depends(require_admin)])
def update_upstream_links(
    device_id: int,
    payload: UpstreamLinksUpdate,
    db: Session = Depends(get_db),
):
    device = _get_device(db, device_id)
    try:
        upstream_monitor.save_links(db, device, [link.model_dump() for link in payload.links])
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return upstream_monitor.payload(db, device)


@router.post("/{device_id}/upstream/check")
def check_upstream(
    device_id: int,
    refresh: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    device = _get_device(db, device_id)
    if refresh:
        route_cache.invalidate(device_id)
    config = upstream_monitor.get_config(db, device.id)
    result = upstream_monitor.check_device(db, device, config, refresh_detection=refresh)
    return {"result": result, "upstream": upstream_monitor.payload(db, device)}


@router.post("/{device_id}/upstream/feedback", dependencies=[Depends(require_admin)])
def upstream_feedback(
    device_id: int,
    payload: UpstreamFeedback,
    db: Session = Depends(get_db),
):
    device = _get_device(db, device_id)
    try:
        detection = upstream.apply_feedback(db, device, payload.interface.strip(), payload.is_upstream)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"detection": detection, "upstream": upstream_monitor.payload(db, device)}


@router.put("/{device_id}", dependencies=[Depends(require_devices_manage)])
def update_device(device_id: int, payload: DeviceUpdate, db: Session = Depends(get_db)):
    device = _get_device(db, device_id)
    if payload.site_id is not None and db.get(Site, payload.site_id) is None:
        raise HTTPException(status_code=400, detail="Site not found")
    for field in ("name", "protocol", "host", "port", "username", "verify_tls", "enabled", "poll_interval_seconds"):
        value = getattr(payload, field)
        if value is not None:
            setattr(device, field, value.strip() if isinstance(value, str) else value)
    if payload.site_id is not None:
        device.site_id = payload.site_id
    if payload.password:
        device.password_enc = encrypt_secret(payload.password)
    if payload.notes is not None:
        device.notes = payload.notes.strip()
    db.commit()
    db.refresh(device)
    route_cache.invalidate(device.id)
    upstream.invalidate(device.id)
    if device.enabled:
        trigger_poll(device.id)
    return device_dict(device, include_secret=True)


@router.delete("/{device_id}", dependencies=[Depends(require_admin)])
def delete_device(device_id: int, db: Session = Depends(get_db)):
    device = _get_device(db, device_id)
    db.delete(device)
    db.commit()
    route_cache.invalidate(device_id)
    upstream.invalidate(device_id)
    return {"ok": True}


@router.post("/{device_id}/poll", dependencies=[Depends(require_admin)])
def poll_now(device_id: int, db: Session = Depends(get_db)):
    device = _get_device(db, device_id)
    result = poll_device(db, device)
    db.refresh(device)
    return {"result": result, "device": device_dict(device, include_secret=True)}


@router.get("/{device_id}/backups")
def list_backups(
    device_id: int,
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    _get_device(db, device_id)
    rows = (
        db.query(ConfigBackup)
        .filter(ConfigBackup.device_id == device_id)
        .order_by(ConfigBackup.created_at.desc(), ConfigBackup.id.desc())
        .limit(limit)
        .all()
    )
    return [config_backup_dict(row) for row in rows]


@router.post("/{device_id}/backups", status_code=201, dependencies=[Depends(require_admin)])
def create_backup(device_id: int, db: Session = Depends(get_db)):
    device = _get_device(db, device_id)
    try:
        record = backups.run_backup(db, device, trigger="manual")
    except MikrotikError as exc:
        raise HTTPException(status_code=502, detail=exc.message) from exc
    db.refresh(device)
    return {
        "backup": config_backup_dict(record),
        "device": device_dict(device, include_secret=True),
    }


@router.get("/{device_id}/backups/{backup_id}")
def get_backup(device_id: int, backup_id: int, db: Session = Depends(get_db)):
    row = (
        db.query(ConfigBackup)
        .filter(ConfigBackup.id == backup_id, ConfigBackup.device_id == device_id)
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Backup not found")
    return {**config_backup_dict(row), "config": row.config}


@router.get("/{device_id}/backups/{backup_id}/download")
def download_backup(device_id: int, backup_id: int, db: Session = Depends(get_db)):
    row = (
        db.query(ConfigBackup)
        .filter(ConfigBackup.id == backup_id, ConfigBackup.device_id == device_id)
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Backup not found")
    return Response(
        content=row.config,
        media_type="text/plain; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{row.filename or "config.rsc"}"'},
    )


@router.delete("/{device_id}/backups/{backup_id}", dependencies=[Depends(require_admin)])
def delete_backup(device_id: int, backup_id: int, db: Session = Depends(get_db)):
    row = (
        db.query(ConfigBackup)
        .filter(ConfigBackup.id == backup_id, ConfigBackup.device_id == device_id)
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Backup not found")
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.put("/{device_id}/backup-schedule", dependencies=[Depends(require_admin)])
def update_backup_schedule(
    device_id: int,
    payload: BackupScheduleUpdate,
    db: Session = Depends(get_db),
):
    device = _get_device(db, device_id)
    device.backup_enabled = payload.enabled
    device.backup_interval_hours = payload.interval_hours
    db.commit()
    db.refresh(device)
    return {"device": device_dict(device, include_secret=True)}


@router.get("/{device_id}/metrics")
def device_metrics(
    device_id: int,
    hours: int = Query(default=6, ge=1, le=168),
    db: Session = Depends(get_db),
):
    _get_device(db, device_id)
    cutoff = utcnow() - timedelta(hours=hours)
    rows = (
        db.query(DeviceMetric)
        .filter(DeviceMetric.device_id == device_id, DeviceMetric.ts >= cutoff)
        .order_by(DeviceMetric.ts)
        .all()
    )
    return [
        {
            "ts": iso(row.ts),
            "cpu_load": row.cpu_load,
            "memory_used_pct": row.memory_used_pct,
            "uptime_seconds": row.uptime_seconds,
            "temperature": row.temperature,
        }
        for row in rows
    ]


@router.get("/{device_id}/interfaces/series")
def interface_series(
    device_id: int,
    interface: str,
    start: datetime | None = Query(default=None),
    end: datetime | None = Query(default=None),
    hours: int = Query(default=1, ge=1, le=168),
    db: Session = Depends(get_db),
):
    _get_device(db, device_id)
    now = utcnow()
    end_dt = as_utc_naive(end) if end else now
    start_dt = as_utc_naive(start) if start else end_dt - timedelta(hours=hours)
    window = end_dt - start_dt
    if window <= timedelta(0):
        raise HTTPException(status_code=422, detail="End must be after start")
    if window > timedelta(days=TRAFFIC_MAX_DAYS):
        raise HTTPException(status_code=422, detail=f"Range is limited to {TRAFFIC_MAX_DAYS} days")

    bucket_seconds = traffic_bucket_seconds(window)
    use_raw = start_dt >= now - timedelta(days=TRAFFIC_RAW_DAYS)
    if use_raw:
        points = _traffic_points_raw(db, device_id, interface, start_dt, end_dt, bucket_seconds)
    else:
        points = _traffic_points_hourly(db, device_id, interface, start_dt, end_dt, bucket_seconds)

    iface = (
        db.query(Interface)
        .filter(Interface.device_id == device_id, Interface.name == interface)
        .first()
    )
    return {
        "interface": interface,
        "start": iso(start_dt),
        "end": iso(end_dt),
        "bucket_seconds": bucket_seconds,
        "source": "raw" if use_raw else "hourly",
        "speed_bps": (iface.speed_bps or 0) if iface else 0,
        "summary": {
            "rx": {**traffic_totals(points, "rx"), "current": iface.rx_bps if iface else 0},
            "tx": {**traffic_totals(points, "tx"), "current": iface.tx_bps if iface else 0},
        },
        "points": points,
    }


def _traffic_points_raw(db: Session, device_id: int, interface: str, start_dt, end_dt, bucket_seconds: int) -> list[dict]:
    filters = (
        InterfaceMetric.device_id == device_id,
        InterfaceMetric.interface_name == interface,
        InterfaceMetric.ts >= start_dt,
        InterfaceMetric.ts <= end_dt,
    )
    points: list[dict] = []
    if db.bind is not None and db.bind.dialect.name == "sqlite":
        bucket = func.cast(func.strftime("%s", InterfaceMetric.ts), Integer) // bucket_seconds
        rows = (
            db.query(
                bucket.label("bucket"),
                func.avg(InterfaceMetric.rx_bps).label("rx_avg"),
                func.min(InterfaceMetric.rx_bps).label("rx_min"),
                func.max(InterfaceMetric.rx_bps).label("rx_max"),
                func.avg(InterfaceMetric.tx_bps).label("tx_avg"),
                func.min(InterfaceMetric.tx_bps).label("tx_min"),
                func.max(InterfaceMetric.tx_bps).label("tx_max"),
                func.count(InterfaceMetric.id).label("samples"),
            )
            .filter(*filters)
            .group_by(bucket)
            .order_by(bucket)
            .all()
        )
        for row in rows:
            begin = datetime.fromtimestamp(int(row.bucket) * bucket_seconds, tz=timezone.utc).replace(tzinfo=None)
            points.append(
                {
                    "ts": iso(begin),
                    "rx_avg": traffic_rate(row.rx_avg),
                    "rx_min": traffic_rate(row.rx_min),
                    "rx_max": traffic_rate(row.rx_max),
                    "tx_avg": traffic_rate(row.tx_avg),
                    "tx_min": traffic_rate(row.tx_min),
                    "tx_max": traffic_rate(row.tx_max),
                    "samples": row.samples,
                }
            )
        return points

    buckets: dict[int, dict] = {}
    for row in db.query(InterfaceMetric).filter(*filters).order_by(InterfaceMetric.ts).all():
        key = int(row.ts.replace(tzinfo=timezone.utc).timestamp() // bucket_seconds) * bucket_seconds
        entry = buckets.setdefault(key, {"rx": [], "tx": []})
        entry["rx"].append(row.rx_bps)
        entry["tx"].append(row.tx_bps)
    for key in sorted(buckets):
        entry = buckets[key]
        begin = datetime.fromtimestamp(key, tz=timezone.utc).replace(tzinfo=None)
        points.append(
            {
                "ts": iso(begin),
                "rx_avg": traffic_rate(sum(entry["rx"]) / len(entry["rx"])),
                "rx_min": traffic_rate(min(entry["rx"])),
                "rx_max": traffic_rate(max(entry["rx"])),
                "tx_avg": traffic_rate(sum(entry["tx"]) / len(entry["tx"])),
                "tx_min": traffic_rate(min(entry["tx"])),
                "tx_max": traffic_rate(max(entry["tx"])),
                "samples": len(entry["rx"]),
            }
        )
    return points


def _traffic_points_hourly(db: Session, device_id: int, interface: str, start_dt, end_dt, bucket_seconds: int) -> list[dict]:
    filters = (
        InterfaceTrafficHour.device_id == device_id,
        InterfaceTrafficHour.interface_name == interface,
        InterfaceTrafficHour.hour_ts >= start_dt,
        InterfaceTrafficHour.hour_ts <= end_dt,
    )
    points: list[dict] = []
    if db.bind is not None and db.bind.dialect.name == "sqlite":
        bucket = func.cast(func.strftime("%s", InterfaceTrafficHour.hour_ts), Integer) // bucket_seconds
        rows = (
            db.query(
                bucket.label("bucket"),
                func.sum(InterfaceTrafficHour.rx_sum).label("rx_sum"),
                func.sum(InterfaceTrafficHour.tx_sum).label("tx_sum"),
                func.min(InterfaceTrafficHour.rx_min).label("rx_min"),
                func.max(InterfaceTrafficHour.rx_max).label("rx_max"),
                func.min(InterfaceTrafficHour.tx_min).label("tx_min"),
                func.max(InterfaceTrafficHour.tx_max).label("tx_max"),
                func.sum(InterfaceTrafficHour.samples).label("samples"),
            )
            .filter(*filters)
            .group_by(bucket)
            .order_by(bucket)
            .all()
        )
        for row in rows:
            samples = int(row.samples or 0)
            if not samples:
                continue
            begin = datetime.fromtimestamp(int(row.bucket) * bucket_seconds, tz=timezone.utc).replace(tzinfo=None)
            points.append(
                {
                    "ts": iso(begin),
                    "rx_avg": traffic_rate((row.rx_sum or 0) / samples),
                    "rx_min": traffic_rate(row.rx_min),
                    "rx_max": traffic_rate(row.rx_max),
                    "tx_avg": traffic_rate((row.tx_sum or 0) / samples),
                    "tx_min": traffic_rate(row.tx_min),
                    "tx_max": traffic_rate(row.tx_max),
                    "samples": samples,
                }
            )
        return points

    buckets: dict[int, dict] = {}
    for row in db.query(InterfaceTrafficHour).filter(*filters).order_by(InterfaceTrafficHour.hour_ts).all():
        key = int(row.hour_ts.replace(tzinfo=timezone.utc).timestamp() // bucket_seconds) * bucket_seconds
        entry = buckets.setdefault(
            key,
            {"rx_sum": 0.0, "tx_sum": 0.0, "rx_min": None, "rx_max": None, "tx_min": None, "tx_max": None, "samples": 0},
        )
        entry["rx_sum"] += row.rx_sum
        entry["tx_sum"] += row.tx_sum
        entry["rx_min"] = row.rx_min if entry["rx_min"] is None else min(entry["rx_min"], row.rx_min)
        entry["rx_max"] = row.rx_max if entry["rx_max"] is None else max(entry["rx_max"], row.rx_max)
        entry["tx_min"] = row.tx_min if entry["tx_min"] is None else min(entry["tx_min"], row.tx_min)
        entry["tx_max"] = row.tx_max if entry["tx_max"] is None else max(entry["tx_max"], row.tx_max)
        entry["samples"] += row.samples
    for key in sorted(buckets):
        entry = buckets[key]
        if not entry["samples"]:
            continue
        begin = datetime.fromtimestamp(key, tz=timezone.utc).replace(tzinfo=None)
        points.append(
            {
                "ts": iso(begin),
                "rx_avg": traffic_rate(entry["rx_sum"] / entry["samples"]),
                "rx_min": traffic_rate(entry["rx_min"]),
                "rx_max": traffic_rate(entry["rx_max"]),
                "tx_avg": traffic_rate(entry["tx_sum"] / entry["samples"]),
                "tx_min": traffic_rate(entry["tx_min"]),
                "tx_max": traffic_rate(entry["tx_max"]),
                "samples": entry["samples"],
            }
        )
    return points


OPTICS_PERIODS = {
    "day": (timedelta(days=1), 300),  # 5-minute buckets
    "month": (timedelta(days=30), 3600),  # hourly buckets
    "year": (timedelta(days=365), 86400),  # daily buckets
}


def _agg(value):
    return round(value, 2) if value is not None else None


@router.get("/{device_id}/optics/series")
def optics_series(
    device_id: int,
    interface: str,
    period: str = Query(default="day", alias="range", pattern="^(day|month|year)$"),
    start: datetime | None = Query(default=None),
    end: datetime | None = Query(default=None),
    db: Session = Depends(get_db),
):
    _get_device(db, device_id)
    if start is not None or end is not None:
        end_dt = as_utc_naive(end) if end else utcnow()
        start_dt = as_utc_naive(start) if start else end_dt - timedelta(days=1)
        window = end_dt - start_dt
        if window <= timedelta(0):
            raise HTTPException(status_code=422, detail="End must be after start")
        if window > timedelta(days=366):
            raise HTTPException(status_code=422, detail="Optics range is limited to 366 days")
        bucket_seconds = 300 if window <= timedelta(days=1) else 3600 if window <= timedelta(days=31) else 86400
    else:
        window, bucket_seconds = OPTICS_PERIODS[period]
        end_dt = utcnow()
        start_dt = end_dt - window
    filters = (
        OpticsMetric.device_id == device_id,
        OpticsMetric.interface_name == interface,
        OpticsMetric.ts >= start_dt,
        OpticsMetric.ts <= end_dt,
    )

    points: list[dict] = []
    if db.bind is not None and db.bind.dialect.name == "sqlite":
        bucket = func.cast(func.strftime("%s", OpticsMetric.ts), Integer) // bucket_seconds
        rows = (
            db.query(
                bucket.label("bucket"),
                func.avg(OpticsMetric.rx_power).label("rx_avg"),
                func.min(OpticsMetric.rx_power).label("rx_min"),
                func.max(OpticsMetric.rx_power).label("rx_max"),
                func.avg(OpticsMetric.tx_power).label("tx_avg"),
                func.min(OpticsMetric.tx_power).label("tx_min"),
                func.max(OpticsMetric.tx_power).label("tx_max"),
                func.avg(OpticsMetric.temperature).label("temp_avg"),
                func.count(OpticsMetric.id).label("samples"),
            )
            .filter(*filters)
            .group_by(bucket)
            .order_by(bucket)
            .all()
        )
        for row in rows:
            start = datetime.fromtimestamp(int(row.bucket) * bucket_seconds, tz=timezone.utc).replace(tzinfo=None)
            points.append(
                {
                    "ts": iso(start),
                    "rx_avg": _agg(row.rx_avg),
                    "rx_min": _agg(row.rx_min),
                    "rx_max": _agg(row.rx_max),
                    "tx_avg": _agg(row.tx_avg),
                    "tx_min": _agg(row.tx_min),
                    "tx_max": _agg(row.tx_max),
                    "temp_avg": _agg(row.temp_avg),
                    "samples": row.samples,
                }
            )
    else:
        buckets: dict[int, dict] = {}
        rows = db.query(OpticsMetric).filter(*filters).order_by(OpticsMetric.ts).all()
        for row in rows:
            key = int(row.ts.replace(tzinfo=timezone.utc).timestamp() // bucket_seconds) * bucket_seconds
            entry = buckets.setdefault(key, {"rx": [], "tx": [], "temp": [], "samples": 0})
            entry["samples"] += 1
            if row.rx_power is not None:
                entry["rx"].append(row.rx_power)
            if row.tx_power is not None:
                entry["tx"].append(row.tx_power)
            if row.temperature is not None:
                entry["temp"].append(row.temperature)
        for key in sorted(buckets):
            entry = buckets[key]
            start = datetime.fromtimestamp(key, tz=timezone.utc).replace(tzinfo=None)
            points.append(
                {
                    "ts": iso(start),
                    "rx_avg": _mean(entry["rx"]),
                    "rx_min": _agg(min(entry["rx"])) if entry["rx"] else None,
                    "rx_max": _agg(max(entry["rx"])) if entry["rx"] else None,
                    "tx_avg": _mean(entry["tx"]),
                    "tx_min": _agg(min(entry["tx"])) if entry["tx"] else None,
                    "tx_max": _agg(max(entry["tx"])) if entry["tx"] else None,
                    "temp_avg": _mean(entry["temp"]),
                    "samples": entry["samples"],
                }
            )
    return points


def _mean(values: list[float]) -> float | None:
    return round(sum(values) / len(values), 2) if values else None


@router.get("/{device_id}/logs")
def device_logs(
    device_id: int,
    severity: str | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
):
    _get_device(db, device_id)
    query = db.query(DeviceLog).filter(DeviceLog.device_id == device_id)
    if severity:
        query = query.filter(DeviceLog.severity == severity)
    rows = query.order_by(DeviceLog.received_at.desc(), DeviceLog.id.desc()).limit(limit).all()
    return [log_dict(row) for row in rows]
