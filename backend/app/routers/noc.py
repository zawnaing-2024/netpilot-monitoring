from collections import Counter, defaultdict
from datetime import timedelta
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from ..database import get_db
from ..deps import get_current_user, require_noc_board_manage
from ..models import (
    Alert,
    Device,
    DeviceLog,
    DeviceMetric,
    Incident,
    Interface,
    MaintenanceWindow,
    RouterAddress,
    Site,
    utcnow,
)
from ..serializers import iso, maintenance_dict
from ..services.availability import device_availability
from ..services.maintenance import window_state
from ..settings_service import get_setting, set_setting

router = APIRouter(prefix="/api/noc", tags=["noc"], dependencies=[Depends(get_current_user)])

LINK_TYPES = ("ether", "sfp", "sfp-sfpplus", "wlan", "wireless", "lte", "bond")
BOARD_SETTING_KEY = "noc_board"
BOARD_MAX_GRAPHS = 12
BOARD_RANGES = ("1h", "2h", "6h", "24h", "7d", "custom")


class NocGraphEntry(BaseModel):
    id: str = Field(default="", max_length=64)
    kind: Literal["traffic", "ping"]
    device_id: int
    interface: str = Field(default="", max_length=120)
    target: str = Field(default="", max_length=253)
    label: str = Field(default="", max_length=120)
    range: str = Field(default="24h", max_length=16)
    custom_start: str = Field(default="", max_length=32)
    custom_end: str = Field(default="", max_length=32)


class NocGraphMove(BaseModel):
    direction: Literal["earlier", "later"]


def _board_graphs(db: Session) -> list[dict]:
    stored = get_setting(db, BOARD_SETTING_KEY, {"graphs": []})
    graphs = stored.get("graphs") if isinstance(stored, dict) else None
    if not isinstance(graphs, list):
        return []
    return [graph for graph in graphs if isinstance(graph, dict)]


def _store_graphs(db: Session, graphs: list[dict]) -> dict:
    values = {"graphs": graphs}
    set_setting(db, BOARD_SETTING_KEY, values)
    return values


def _validate_entry(db: Session, entry: NocGraphEntry) -> None:
    if entry.kind == "traffic" and not entry.interface:
        raise HTTPException(status_code=422, detail="Bandwidth graphs need an interface")
    if entry.kind == "ping" and not entry.target:
        raise HTTPException(status_code=422, detail="Ping graphs need a target")
    if entry.range not in BOARD_RANGES:
        raise HTTPException(status_code=422, detail=f"Unsupported range {entry.range}")
    if db.get(Device, entry.device_id) is None:
        raise HTTPException(status_code=422, detail=f"Unknown device id {entry.device_id}")


def _same_graph(left: dict, right: NocGraphEntry) -> bool:
    if left.get("kind") != right.kind or left.get("device_id") != right.device_id:
        return False
    if right.kind == "traffic":
        return left.get("interface") == right.interface
    return left.get("target") == right.target


@router.get("/board")
def get_board(db: Session = Depends(get_db)):
    return {"graphs": _board_graphs(db)}


@router.post("/board/graphs", status_code=201, dependencies=[Depends(require_noc_board_manage)])
def add_graph(payload: NocGraphEntry, db: Session = Depends(get_db)):
    _validate_entry(db, payload)
    graphs = _board_graphs(db)
    if len(graphs) >= BOARD_MAX_GRAPHS:
        raise HTTPException(status_code=422, detail=f"The board holds up to {BOARD_MAX_GRAPHS} graphs")
    if any(_same_graph(graph, payload) for graph in graphs):
        raise HTTPException(status_code=409, detail="That graph is already on the board")
    entry = payload.model_dump()
    entry["id"] = uuid4().hex
    graphs.append(entry)
    return _store_graphs(db, graphs)


@router.put("/board/graphs/{graph_id}", dependencies=[Depends(require_noc_board_manage)])
def update_graph(graph_id: str, payload: NocGraphEntry, db: Session = Depends(get_db)):
    _validate_entry(db, payload)
    graphs = _board_graphs(db)
    index = next((i for i, graph in enumerate(graphs) if graph.get("id") == graph_id), None)
    if index is None:
        raise HTTPException(status_code=404, detail="Graph is no longer on the board")
    entry = payload.model_dump()
    entry["id"] = graph_id
    graphs[index] = entry
    return _store_graphs(db, graphs)


@router.delete("/board/graphs/{graph_id}", dependencies=[Depends(require_noc_board_manage)])
def delete_graph(graph_id: str, db: Session = Depends(get_db)):
    graphs = _board_graphs(db)
    remaining = [graph for graph in graphs if graph.get("id") != graph_id]
    if len(remaining) == len(graphs):
        raise HTTPException(status_code=404, detail="Graph is no longer on the board")
    return _store_graphs(db, remaining)


@router.post("/board/graphs/{graph_id}/move", dependencies=[Depends(require_noc_board_manage)])
def move_graph(graph_id: str, payload: NocGraphMove, db: Session = Depends(get_db)):
    graphs = _board_graphs(db)
    index = next((i for i, graph in enumerate(graphs) if graph.get("id") == graph_id), None)
    if index is None:
        raise HTTPException(status_code=404, detail="Graph is no longer on the board")
    target = index - 1 if payload.direction == "earlier" else index + 1
    if 0 <= target < len(graphs):
        graphs[index], graphs[target] = graphs[target], graphs[index]
        return _store_graphs(db, graphs)
    return {"graphs": graphs}

AGING_BUCKETS = (
    ("<15m", 0, 900),
    ("15m–1h", 900, 3600),
    ("1–4h", 3600, 4 * 3600),
    ("4–24h", 4 * 3600, 24 * 3600),
    (">24h", 24 * 3600, None),
)


def _average_seconds(pairs: list[float]) -> float | None:
    values = [value for value in pairs if value >= 0]
    if not values:
        return None
    return round(sum(values) / len(values))


@router.get("/overview")
def overview(hours: int = Query(default=24, ge=1, le=168), db: Session = Depends(get_db)):
    now = utcnow()
    start = now - timedelta(hours=hours)
    devices = db.query(Device).options(joinedload(Device.site)).order_by(Device.name).all()
    device_names = {device.id: device.name for device in devices}
    site_names = {site.id: site.name for site in db.query(Site).all()}
    enabled_ids = [device.id for device in devices if device.enabled]

    metric_rows: dict[int, list[DeviceMetric]] = defaultdict(list)
    if enabled_ids:
        for row in (
            db.query(DeviceMetric)
            .filter(DeviceMetric.device_id.in_(enabled_ids), DeviceMetric.ts >= start)
            .order_by(DeviceMetric.device_id, DeviceMetric.ts)
            .all()
        ):
            metric_rows[row.device_id].append(row)
    sample_timestamps = {device_id: [row.ts for row in rows] for device_id, rows in metric_rows.items()}

    windows = (
        db.query(MaintenanceWindow)
        .filter(MaintenanceWindow.ends_at >= now, MaintenanceWindow.starts_at <= now + timedelta(hours=24))
        .order_by(MaintenanceWindow.starts_at)
        .all()
    )
    active_windows = [window for window in windows if window_state(window, now) == "active"]
    maintenance_device_ids = {
        window.device_id for window in active_windows if window.scope == "device" and window.device_id
    }
    maintenance_site_ids = {
        window.site_id for window in active_windows if window.scope == "site" and window.site_id
    }
    all_in_maintenance = any(window.scope == "all" for window in active_windows)

    active_alerts = (
        db.query(Alert)
        .options(joinedload(Alert.device))
        .filter(Alert.status.in_(("open", "acknowledged")))
        .all()
    )
    suppressed_alerts = db.query(Alert).filter(Alert.status == "suppressed").count()
    alerts_by_device = Counter(alert.device_id for alert in active_alerts if alert.device_id)
    critical_by_device = Counter(
        alert.device_id for alert in active_alerts if alert.device_id and alert.severity == "critical"
    )

    acked = (
        db.query(Alert)
        .filter(Alert.acknowledged_at.isnot(None), Alert.acknowledged_at >= start)
        .all()
    )
    resolved = (
        db.query(Alert).filter(Alert.resolved_at.isnot(None), Alert.resolved_at >= start).all()
    )
    ack_times = [
        (alert.acknowledged_at - alert.created_at).total_seconds()
        for alert in acked
        if alert.acknowledged_at and alert.acknowledged_at > alert.created_at
    ]
    resolve_times = [
        (alert.resolved_at - alert.created_at).total_seconds()
        for alert in resolved
        if alert.resolved_at and alert.resolved_at > alert.created_at
    ]
    oldest_age = (
        max((now - alert.created_at).total_seconds() for alert in active_alerts)
        if active_alerts
        else None
    )
    aging = []
    for label, lower, upper in AGING_BUCKETS:
        count = sum(
            1
            for alert in active_alerts
            if (now - alert.created_at).total_seconds() >= lower
            and (upper is None or (now - alert.created_at).total_seconds() < upper)
        )
        aging.append({"label": label, "count": count})
    rule_counts = Counter(alert.rule for alert in active_alerts)

    device_rows = []
    fleet_monitored = 0
    fleet_down = 0.0
    for device in devices:
        rows = metric_rows.get(device.id, [])
        span_start = max(start, device.created_at) if device.created_at else start
        stats = device_availability(
            rows,
            max(int(device.poll_interval_seconds or 60), 15),
            span_start,
            now,
            sample_timestamps,
            device.id,
        )
        in_maintenance = (
            all_in_maintenance
            or device.id in maintenance_device_ids
            or (device.site_id is not None and device.site_id in maintenance_site_ids)
        )
        if device.enabled and stats["availability_pct"] is not None:
            fleet_monitored += stats["monitored_seconds"]
            fleet_down += stats["monitored_seconds"] * (100 - stats["availability_pct"]) / 100
        poll_stale = bool(
            device.enabled
            and device.last_polled_at
            and (now - device.last_polled_at).total_seconds()
            > max(int(device.poll_interval_seconds or 60) * 3, 120)
        )
        backup_age_hours = (
            round((now - device.last_backup_at).total_seconds() / 3600, 1)
            if device.last_backup_at
            else None
        )
        backup_stale = bool(
            device.backup_enabled
            and (backup_age_hours is None or backup_age_hours > device.backup_interval_hours * 1.5)
        )
        device_rows.append(
            {
                "id": device.id,
                "name": device.name,
                "site_name": device.site.name if device.site else None,
                "status": device.status,
                "enabled": device.enabled,
                "poll_interval_seconds": device.poll_interval_seconds,
                "last_polled_at": iso(device.last_polled_at),
                "last_seen_at": iso(device.last_seen_at),
                "uptime_seconds": device.uptime_seconds,
                "cpu_load": device.cpu_load,
                "memory_used_pct": device.memory_used_pct,
                "temperature": device.temperature,
                "open_alerts": alerts_by_device.get(device.id, 0),
                "critical_alerts": critical_by_device.get(device.id, 0),
                "in_maintenance": in_maintenance,
                "poll_stale": poll_stale,
                "backup_enabled": device.backup_enabled,
                "last_backup_at": iso(device.last_backup_at),
                "backup_status": device.last_backup_status,
                "backup_age_hours": backup_age_hours,
                "backup_stale": backup_stale,
                **stats,
            }
        )

    fleet_availability = (
        round(100 - fleet_down / fleet_monitored * 100, 2) if fleet_monitored else None
    )

    incidents = (
        db.query(Incident)
        .filter(Incident.status.in_(("open", "investigating")))
        .order_by(Incident.created_at)
        .limit(10)
        .all()
    )

    interfaces = db.query(Interface).options(joinedload(Interface.device)).all()
    addressed = {
        (row.device_id, row.interface)
        for row in db.query(RouterAddress).filter(RouterAddress.disabled.is_(False)).all()
    }
    down_links = []
    optic_faults = []
    for iface in interfaces:
        if iface.device is None or not iface.device.enabled:
            continue
        in_use = bool(
            iface.comment
            or (iface.device_id, iface.name) in addressed
            or (iface.rx_bytes or 0) + (iface.tx_bytes or 0) > 0
            or iface.iface_type.startswith("sfp")
        )
        if not iface.disabled and not iface.running and iface.iface_type in LINK_TYPES and in_use:
            down_links.append(
                {
                    "device_id": iface.device_id,
                    "device_name": iface.device.name,
                    "interface": iface.name,
                    "iface_type": iface.iface_type,
                    "comment": iface.comment,
                    "last_seen_at": iso(iface.last_seen_at),
                }
            )
        if iface.sfp_present and (iface.sfp_rx_loss or iface.sfp_tx_fault):
            optic_faults.append(
                {
                    "device_id": iface.device_id,
                    "device_name": iface.device.name,
                    "interface": iface.name,
                    "rx_power": iface.sfp_rx_power,
                    "tx_power": iface.sfp_tx_power,
                    "rx_loss": bool(iface.sfp_rx_loss),
                    "tx_fault": bool(iface.sfp_tx_fault),
                }
            )

    log_cutoff = now - timedelta(hours=24)
    log_rows = (
        db.query(DeviceLog.device_id, DeviceLog.severity, func.count(DeviceLog.id))
        .filter(DeviceLog.received_at >= log_cutoff, DeviceLog.severity.in_(("warning", "error")))
        .group_by(DeviceLog.device_id, DeviceLog.severity)
        .all()
    )
    logs_by_device: dict[int, dict[str, int]] = defaultdict(lambda: {"warning": 0, "error": 0})
    for device_id, severity, count in log_rows:
        logs_by_device[device_id][severity] = count
    log_totals = {"warning": 0, "error": 0}
    for counts in logs_by_device.values():
        log_totals["warning"] += counts["warning"]
        log_totals["error"] += counts["error"]
    top_log_devices = sorted(
        (
            {
                "device_id": device_id,
                "device_name": device_names.get(device_id, f"Device {device_id}"),
                "warning": counts["warning"],
                "error": counts["error"],
            }
            for device_id, counts in logs_by_device.items()
        ),
        key=lambda item: (item["error"], item["warning"]),
        reverse=True,
    )[:5]

    stale_backups = [
        {
            "device_id": row["id"],
            "device_name": row["name"],
            "age_hours": row["backup_age_hours"],
            "status": row["backup_status"],
        }
        for row in device_rows
        if row["backup_stale"] or row["backup_status"] == "error"
    ]

    severity_rank = {"info": 0, "warning": 1, "critical": 2}
    upstream_map: dict[int, dict] = {}
    for alert in active_alerts:
        if alert.rule != "upstream_degraded":
            continue
        key = alert.device_id or 0
        entry = upstream_map.get(key)
        if entry is None:
            entry = {
                "device_id": alert.device_id,
                "device_name": alert.device.name if alert.device else None,
                "severity": alert.severity,
                "targets": 0,
                "since": alert.created_at,
            }
            upstream_map[key] = entry
        entry["targets"] += 1
        if severity_rank.get(alert.severity, 0) > severity_rank.get(entry["severity"], 0):
            entry["severity"] = alert.severity
        if alert.created_at < entry["since"]:
            entry["since"] = alert.created_at
    upstream_degraded = [
        {**entry, "since": iso(entry["since"])}
        for entry in sorted(
            upstream_map.values(),
            key=lambda item: (-severity_rank.get(item["severity"], 0), item["device_name"] or ""),
        )
    ]

    return {
        "generated_at": iso(now),
        "window": {"hours": hours, "start": iso(start), "end": iso(now)},
        "sla": {
            "availability_pct": fleet_availability,
            "devices_total": len(devices),
            "devices_enabled": len(enabled_ids),
            "devices_reporting": sum(1 for row in device_rows if row["samples"] > 0 and row["enabled"]),
            "devices_online": sum(1 for row in device_rows if row["status"] == "online"),
            "devices_offline": sum(1 for row in device_rows if row["status"] == "offline"),
            "gaps": sum(row["gaps"] for row in device_rows),
            "collector_gaps": sum(row["collector_gaps"] for row in device_rows),
            "reboots": sum(row["reboots"] for row in device_rows),
            "monitored_seconds": fleet_monitored,
        },
        "devices": device_rows,
        "alerts": {
            "open": sum(1 for alert in active_alerts if alert.status == "open"),
            "acknowledged": sum(1 for alert in active_alerts if alert.status == "acknowledged"),
            "suppressed": suppressed_alerts,
            "critical": sum(1 for alert in active_alerts if alert.severity == "critical"),
            "oldest_age_seconds": round(oldest_age) if oldest_age is not None else None,
            "mtta_seconds": _average_seconds(ack_times),
            "mttr_seconds": _average_seconds(resolve_times),
            "acked_count": len(ack_times),
            "resolved_count": len(resolve_times),
            "aging": aging,
            "by_rule": [
                {"rule": rule, "count": count} for rule, count in rule_counts.most_common(5)
            ],
            "upstream_degraded": upstream_degraded,
        },
        "incidents": [
            {
                "id": incident.id,
                "title": incident.title,
                "severity": incident.severity,
                "status": incident.status,
                "device_id": incident.device_id,
                "device_name": device_names.get(incident.device_id) if incident.device_id else None,
                "site_name": site_names.get(incident.site_id) if incident.site_id else None,
                "created_at": iso(incident.created_at),
                "age_seconds": round((now - incident.created_at).total_seconds()),
            }
            for incident in incidents
        ],
        "maintenance": {
            "active": [
                {
                    **maintenance_dict(
                        window,
                        "active",
                        device_names.get(window.device_id) if window.device_id else None,
                        site_names.get(window.site_id) if window.site_id else None,
                    ),
                    "remaining_seconds": round((window.ends_at - now).total_seconds()),
                }
                for window in active_windows
            ],
            "upcoming": [
                {
                    **maintenance_dict(
                        window,
                        "scheduled",
                        device_names.get(window.device_id) if window.device_id else None,
                        site_names.get(window.site_id) if window.site_id else None,
                    ),
                    "starts_in_seconds": round((window.starts_at - now).total_seconds()),
                }
                for window in windows
                if window.starts_at > now
            ],
        },
        "links": {
            "down": down_links[:12],
            "down_count": len(down_links),
            "optic_faults": optic_faults[:12],
            "optic_fault_count": len(optic_faults),
        },
        "logs": {
            "window_hours": 24,
            "warning": log_totals["warning"],
            "error": log_totals["error"],
            "top_devices": top_log_devices,
        },
        "backups": {
            "stale": stale_backups[:12],
            "stale_count": len(stale_backups),
        },
    }
