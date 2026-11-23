from datetime import datetime

from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

from ..models import Device, MaintenanceWindow, utcnow


def active_window(db: Session, device: Device, now: datetime | None = None) -> MaintenanceWindow | None:
    now = now or utcnow()
    clauses = [
        MaintenanceWindow.scope == "all",
        and_(MaintenanceWindow.scope == "device", MaintenanceWindow.device_id == device.id),
    ]
    if device.site_id is not None:
        clauses.append(and_(MaintenanceWindow.scope == "site", MaintenanceWindow.site_id == device.site_id))
    return (
        db.query(MaintenanceWindow)
        .filter(MaintenanceWindow.starts_at <= now, MaintenanceWindow.ends_at > now, or_(*clauses))
        .order_by(MaintenanceWindow.ends_at.desc())
        .first()
    )


def window_state(window: MaintenanceWindow, now: datetime | None = None) -> str:
    now = now or utcnow()
    if window.starts_at > now:
        return "scheduled"
    if window.ends_at <= now:
        return "ended"
    return "active"
