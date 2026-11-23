from collections import defaultdict
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import Integer, and_, func
from sqlalchemy.orm import Session, joinedload

from ..database import get_db
from ..deps import get_current_user
from ..models import (
    Alert,
    AppTrafficSample,
    Device,
    DeviceLog,
    DeviceMetric,
    Incident,
    Interface,
    InterfaceMetric,
    InterfaceTrafficHour,
    Site,
    utcnow,
)
from ..serializers import alert_dict, device_dict, iso, site_dict
from ..services import app_traffic
from ..services.traffic import (
    TRAFFIC_CATEGORIES,
    TRAFFIC_CATEGORY_LABELS,
    TRAFFIC_MAX_DAYS,
    TRAFFIC_RAW_DAYS,
    as_utc_naive,
    interface_category,
    interface_category_sql,
    traffic_bucket_seconds,
    traffic_rate,
    traffic_totals,
)

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"], dependencies=[Depends(get_current_user)])


@router.get("")
def dashboard(db: Session = Depends(get_db)):
    now = utcnow()
    devices = db.query(Device).options(joinedload(Device.site)).order_by(Device.name).all()
    sites = db.query(Site).order_by(Site.name).all()
    open_alerts = (
        db.query(Alert)
        .options(joinedload(Alert.device), joinedload(Alert.site))
        .filter(Alert.status.in_(["open", "acknowledged"]))
        .order_by(Alert.last_seen_at.desc())
        .all()
    )
    incidents_open = (
        db.query(Incident).filter(Incident.status.in_(["open", "investigating"])).count()
    )

    log_counts = dict(
        db.query(DeviceLog.severity, func.count(DeviceLog.id))
        .filter(DeviceLog.received_at >= now - timedelta(hours=24))
        .group_by(DeviceLog.severity)
        .all()
    )

    online = sum(1 for d in devices if d.status == "online")
    offline = sum(1 for d in devices if d.status == "offline")

    device_alerts = defaultdict(int)
    for alert in open_alerts:
        if alert.device_id:
            device_alerts[alert.device_id] += 1

    site_rows = []
    for site in sites:
        site_devices = [d for d in devices if d.site_id == site.id]
        data = site_dict(site)
        data.update(
            {
                "device_count": len(site_devices),
                "online_count": sum(1 for d in site_devices if d.status == "online"),
                "offline_count": sum(1 for d in site_devices if d.status == "offline"),
                "open_alerts": sum(1 for a in open_alerts if a.site_id == site.id),
            }
        )
        site_rows.append(data)

    traffic_cutoff = now - timedelta(hours=1)
    traffic_rows = (
        db.query(InterfaceMetric.ts, InterfaceMetric.rx_bps, InterfaceMetric.tx_bps)
        .filter(InterfaceMetric.ts >= traffic_cutoff)
        .all()
    )
    buckets: dict[str, dict[str, float]] = {}
    for ts, rx, tx in traffic_rows:
        key = ts.replace(second=0).isoformat()
        bucket = buckets.setdefault(key, {"rx_bps": 0.0, "tx_bps": 0.0})
        bucket["rx_bps"] += rx or 0
        bucket["tx_bps"] += tx or 0
    traffic = [
        {"ts": key + "Z", "rx_bps": round(value["rx_bps"], 1), "tx_bps": round(value["tx_bps"], 1)}
        for key, value in sorted(buckets.items())
    ]

    cpu_cutoff = now - timedelta(hours=6)
    metrics = (
        db.query(DeviceMetric)
        .filter(DeviceMetric.ts >= cpu_cutoff)
        .order_by(DeviceMetric.ts)
        .all()
    )
    cpu_buckets: dict[str, dict[str, list[float]]] = {}
    for row in metrics:
        bucket_key = row.ts.replace(minute=(row.ts.minute // 5) * 5, second=0, microsecond=0).isoformat()
        bucket = cpu_buckets.setdefault(bucket_key, {"cpu": [], "mem": []})
        if row.cpu_load is not None:
            bucket["cpu"].append(row.cpu_load)
        if row.memory_used_pct is not None:
            bucket["mem"].append(row.memory_used_pct)
    cpu_series = [
        {
            "ts": key + "Z",
            "cpu": round(sum(values["cpu"]) / len(values["cpu"]), 1) if values["cpu"] else None,
            "memory": round(sum(values["mem"]) / len(values["mem"]), 1) if values["mem"] else None,
        }
        for key, values in sorted(cpu_buckets.items())
    ]

    talkers = (
        db.query(Interface)
        .options(joinedload(Interface.device))
        .order_by((Interface.rx_bps + Interface.tx_bps).desc())
        .limit(5)
        .all()
    )
    top_talkers = [
        {
            "device_id": iface.device_id,
            "device_name": iface.device.name if iface.device else None,
            "interface": iface.name,
            "rx_bps": iface.rx_bps,
            "tx_bps": iface.tx_bps,
            "running": iface.running,
        }
        for iface in talkers
    ]

    return {
        "generated_at": iso(now),
        "stats": {
            "devices_total": len(devices),
            "devices_online": online,
            "devices_offline": offline,
            "devices_pending": sum(1 for d in devices if d.status not in ("online", "offline")),
            "sites_total": len(sites),
            "alerts_open": len(open_alerts),
            "alerts_critical": sum(1 for a in open_alerts if a.severity == "critical"),
            "alerts_acknowledged": sum(1 for a in open_alerts if a.status == "acknowledged"),
            "incidents_open": incidents_open,
            "logs_24h": sum(log_counts.values()),
            "logs_warning_24h": log_counts.get("warning", 0),
            "logs_error_24h": log_counts.get("error", 0),
        },
        "sites": site_rows,
        "devices": [
            {
                **device_dict(device),
                "open_alerts": device_alerts.get(device.id, 0),
            }
            for device in devices
        ],
        "recent_alerts": [alert_dict(alert) for alert in open_alerts[:8]],
        "traffic": traffic,
        "cpu_series": cpu_series,
        "top_talkers": top_talkers,
    }


def _fleet_rows_raw(db: Session, start_dt, end_dt, bucket_seconds: int):
    bucket = func.cast(func.strftime("%s", InterfaceMetric.ts), Integer) // bucket_seconds
    category = interface_category_sql().label("category")
    inner = (
        db.query(
            bucket.label("bucket"),
            category,
            InterfaceMetric.device_id.label("device_id"),
            InterfaceMetric.interface_name.label("interface_name"),
            func.avg(InterfaceMetric.rx_bps).label("rx_avg"),
            func.min(InterfaceMetric.rx_bps).label("rx_min"),
            func.max(InterfaceMetric.rx_bps).label("rx_max"),
            func.avg(InterfaceMetric.tx_bps).label("tx_avg"),
            func.min(InterfaceMetric.tx_bps).label("tx_min"),
            func.max(InterfaceMetric.tx_bps).label("tx_max"),
            func.count(InterfaceMetric.id).label("samples"),
        )
        .join(
            Interface,
            and_(
                Interface.device_id == InterfaceMetric.device_id,
                Interface.name == InterfaceMetric.interface_name,
            ),
        )
        .filter(InterfaceMetric.ts >= start_dt, InterfaceMetric.ts <= end_dt)
        .group_by(bucket, category, InterfaceMetric.device_id, InterfaceMetric.interface_name)
        .subquery()
    )
    return (
        db.query(
            inner.c.bucket,
            inner.c.category,
            func.sum(inner.c.rx_avg).label("rx_avg"),
            func.sum(inner.c.rx_min).label("rx_min"),
            func.sum(inner.c.rx_max).label("rx_max"),
            func.sum(inner.c.tx_avg).label("tx_avg"),
            func.sum(inner.c.tx_min).label("tx_min"),
            func.sum(inner.c.tx_max).label("tx_max"),
            func.sum(inner.c.samples).label("samples"),
        )
        .group_by(inner.c.bucket, inner.c.category)
        .order_by(inner.c.bucket)
        .all()
    )


def _fleet_rows_hourly(db: Session, start_dt, end_dt, bucket_seconds: int):
    bucket = func.cast(func.strftime("%s", InterfaceTrafficHour.hour_ts), Integer) // bucket_seconds
    category = interface_category_sql().label("category")
    inner = (
        db.query(
            bucket.label("bucket"),
            category,
            InterfaceTrafficHour.device_id.label("device_id"),
            InterfaceTrafficHour.interface_name.label("interface_name"),
            func.sum(InterfaceTrafficHour.rx_sum).label("rx_sum"),
            func.sum(InterfaceTrafficHour.tx_sum).label("tx_sum"),
            func.min(InterfaceTrafficHour.rx_min).label("rx_min"),
            func.max(InterfaceTrafficHour.rx_max).label("rx_max"),
            func.min(InterfaceTrafficHour.tx_min).label("tx_min"),
            func.max(InterfaceTrafficHour.tx_max).label("tx_max"),
            func.sum(InterfaceTrafficHour.samples).label("samples"),
        )
        .join(
            Interface,
            and_(
                Interface.device_id == InterfaceTrafficHour.device_id,
                Interface.name == InterfaceTrafficHour.interface_name,
            ),
        )
        .filter(InterfaceTrafficHour.hour_ts >= start_dt, InterfaceTrafficHour.hour_ts <= end_dt)
        .group_by(bucket, category, InterfaceTrafficHour.device_id, InterfaceTrafficHour.interface_name)
        .subquery()
    )
    return (
        db.query(
            inner.c.bucket,
            inner.c.category,
            func.sum(inner.c.rx_sum * 1.0 / inner.c.samples).label("rx_avg"),
            func.sum(inner.c.tx_sum * 1.0 / inner.c.samples).label("tx_avg"),
            func.sum(inner.c.rx_min).label("rx_min"),
            func.sum(inner.c.rx_max).label("rx_max"),
            func.sum(inner.c.tx_min).label("tx_min"),
            func.sum(inner.c.tx_max).label("tx_max"),
            func.sum(inner.c.samples).label("samples"),
        )
        .group_by(inner.c.bucket, inner.c.category)
        .order_by(inner.c.bucket)
        .all()
    )


@router.get("/traffic-by-type")
def traffic_by_type(
    start: datetime | None = Query(default=None),
    end: datetime | None = Query(default=None),
    hours: int = Query(default=24, ge=1, le=24 * TRAFFIC_MAX_DAYS),
    db: Session = Depends(get_db),
):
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
        rows = _fleet_rows_raw(db, start_dt, end_dt, bucket_seconds)
    else:
        rows = _fleet_rows_hourly(db, start_dt, end_dt, bucket_seconds)

    points_by_category: dict[str, list[dict]] = {key: [] for key in TRAFFIC_CATEGORIES}
    for row in rows:
        points = points_by_category.get(row.category)
        if points is None:
            continue
        begin = datetime.fromtimestamp(
            int(row.bucket) * bucket_seconds, tz=timezone.utc
        ).replace(tzinfo=None)
        points.append(
            {
                "ts": iso(begin),
                "rx_avg": traffic_rate(row.rx_avg),
                "rx_min": traffic_rate(row.rx_min),
                "rx_max": traffic_rate(row.rx_max),
                "tx_avg": traffic_rate(row.tx_avg),
                "tx_min": traffic_rate(row.tx_min),
                "tx_max": traffic_rate(row.tx_max),
                "samples": int(row.samples or 0),
            }
        )

    live = {
        key: {"rx": 0.0, "tx": 0.0, "link_bps": 0, "interface_count": 0}
        for key in TRAFFIC_CATEGORIES
    }
    for iface in db.query(Interface).all():
        entry = live[interface_category(iface.name, iface.iface_type, iface.sfp_present)]
        entry["interface_count"] += 1
        entry["rx"] += iface.rx_bps or 0
        entry["tx"] += iface.tx_bps or 0
        entry["link_bps"] += iface.speed_bps or 0

    categories = []
    for key in TRAFFIC_CATEGORIES:
        points = points_by_category[key]
        entry = live[key]
        categories.append(
            {
                "key": key,
                "label": TRAFFIC_CATEGORY_LABELS[key],
                "interface_count": entry["interface_count"],
                "link_bps": entry["link_bps"],
                "summary": {
                    "rx": {**traffic_totals(points, "rx"), "current": round(entry["rx"], 1)},
                    "tx": {**traffic_totals(points, "tx"), "current": round(entry["tx"], 1)},
                },
                "points": points,
            }
        )

    return {
        "start": iso(start_dt),
        "end": iso(end_dt),
        "bucket_seconds": bucket_seconds,
        "source": "raw" if use_raw else "hourly",
        "categories": categories,
    }


@router.get("/app-traffic")
def app_traffic_snapshot(db: Session = Depends(get_db)):
    now = utcnow()
    since = now - timedelta(hours=24)
    devices = db.query(Device).options(joinedload(Device.site)).order_by(Device.name).all()
    rows = (
        db.query(AppTrafficSample)
        .filter(AppTrafficSample.ts >= since)
        .order_by(AppTrafficSample.ts)
        .all()
    )

    # A zero-total batch is a failed torch read stored by an older build; it must
    # not mask the last real mix or report 0 bps while the router is busy.
    batch_totals: dict[tuple[int, datetime], float] = defaultdict(float)
    for row in rows:
        batch_totals[(row.device_id, row.ts)] += (row.rx_bps or 0) + (row.tx_bps or 0)

    latest_ts: dict[int, datetime] = {}
    for (device_id, ts), total in batch_totals.items():
        if total <= 0:
            continue
        if device_id not in latest_ts or ts > latest_ts[device_id]:
            latest_ts[device_id] = ts
    latest_interface: dict[int, str] = {}
    for row in rows:
        if row.ts == latest_ts.get(row.device_id):
            latest_interface[row.device_id] = row.interface_name

    # Each sample summarises the rate for one capture; integrating the stored
    # rates over the sampling interval estimates the 24-hour volume per category.
    sample_seconds = app_traffic.APP_TRAFFIC_INTERVAL.total_seconds()
    volume: dict[int, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for row in rows:
        volume[row.device_id][row.category] += ((row.rx_bps or 0) + (row.tx_bps or 0)) / 8 * sample_seconds

    current_rates: dict[int, dict[str, list[float]]] = defaultdict(lambda: defaultdict(lambda: [0.0, 0.0]))
    trend: dict[int, dict[datetime, dict[str, list[float]]]] = defaultdict(lambda: defaultdict(dict))
    for row in rows:
        hour = row.ts.replace(minute=0, second=0, microsecond=0)
        bucket = trend[row.device_id][hour].setdefault(row.category, [0.0, 0])
        bucket[0] += (row.rx_bps or 0) + (row.tx_bps or 0)
        bucket[1] += 1
        if row.ts == latest_ts.get(row.device_id):
            rates = current_rates[row.device_id][row.category]
            rates[0] += row.rx_bps or 0
            rates[1] += row.tx_bps or 0

    payload_devices = []
    for device in devices:
        rates = current_rates.get(device.id, {})
        categories: dict[str, float] = {}
        total = 0.0
        for key in app_traffic.APP_CATEGORIES:
            rx, tx = rates.get(key, (0.0, 0.0))
            value = round(rx + tx, 1)
            categories[key] = value
            total += value

        points = []
        for hour in sorted(trend.get(device.id, {})):
            hour_values: dict[str, float] = {}
            hour_total = 0.0
            for key in app_traffic.APP_CATEGORIES:
                sum_value, count = trend[device.id][hour].get(key, (0.0, 0))
                value = round(sum_value / count, 1) if count else 0.0
                hour_values[key] = value
                hour_total += value
            points.append({"hour": iso(hour), "total_bps": round(hour_total, 1), "categories": hour_values})

        volumes = volume.get(device.id, {})
        volume_categories = {
            key: round(volumes.get(key, 0.0)) for key in app_traffic.APP_CATEGORIES
        }

        payload_devices.append(
            {
                "device_id": device.id,
                "device_name": device.name,
                "site_name": device.site.name if device.site else None,
                "routeros_version": device.routeros_version or "",
                "status": device.app_traffic_status or "",
                "status_at": iso(device.app_traffic_status_at),
                "interface_name": latest_interface.get(device.id),
                "sampled_at": iso(latest_ts.get(device.id)),
                "total_bps": round(total, 1),
                "categories": categories,
                "volume_bytes": volume_categories,
                "total_bytes": sum(volume_categories.values()),
                "trend": points,
            }
        )

    return {
        "categories": [
            {"id": key, "label": app_traffic.APP_CATEGORY_LABELS[key]}
            for key in app_traffic.APP_CATEGORIES
        ],
        "devices": payload_devices,
    }
