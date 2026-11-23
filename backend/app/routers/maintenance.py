from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user, require_admin
from ..models import Device, MaintenanceWindow, Site, User, utcnow
from ..schemas import MaintenanceCreate, MaintenanceUpdate
from ..serializers import maintenance_dict
from ..services.maintenance import window_state

router = APIRouter(prefix="/api/maintenance", tags=["maintenance"], dependencies=[Depends(get_current_user)])


def _naive_utc(value: datetime) -> datetime:
    if value.tzinfo is not None:
        return value.astimezone(timezone.utc).replace(tzinfo=None)
    return value


def _names(db: Session) -> tuple[dict[int, str], dict[int, str]]:
    return (
        {device.id: device.name for device in db.query(Device).all()},
        {site.id: site.name for site in db.query(Site).all()},
    )


@router.get("")
def list_windows(limit: int = Query(default=200, ge=1, le=500), db: Session = Depends(get_db)):
    windows = db.query(MaintenanceWindow).order_by(MaintenanceWindow.starts_at.desc()).limit(limit).all()
    devices, sites = _names(db)
    now = utcnow()
    return [
        maintenance_dict(
            window,
            window_state(window, now),
            devices.get(window.device_id) if window.device_id else None,
            sites.get(window.site_id) if window.site_id else None,
        )
        for window in windows
    ]


@router.post("", status_code=201, dependencies=[Depends(require_admin)])
def create_window(
    payload: MaintenanceCreate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if payload.scope == "device" and db.get(Device, payload.device_id) is None:
        raise HTTPException(status_code=422, detail="Device not found")
    if payload.scope == "site" and db.get(Site, payload.site_id) is None:
        raise HTTPException(status_code=422, detail="Site not found")
    window = MaintenanceWindow(
        name=payload.name.strip(),
        reason=payload.reason.strip(),
        scope=payload.scope,
        device_id=payload.device_id if payload.scope == "device" else None,
        site_id=payload.site_id if payload.scope == "site" else None,
        starts_at=_naive_utc(payload.starts_at),
        ends_at=_naive_utc(payload.ends_at),
        created_by=user.username,
        created_at=utcnow(),
    )
    db.add(window)
    db.commit()
    db.refresh(window)
    devices, sites = _names(db)
    return maintenance_dict(
        window,
        window_state(window),
        devices.get(window.device_id) if window.device_id else None,
        sites.get(window.site_id) if window.site_id else None,
    )


@router.patch("/{window_id}", dependencies=[Depends(require_admin)])
def update_window(window_id: int, payload: MaintenanceUpdate, db: Session = Depends(get_db)):
    window = db.get(MaintenanceWindow, window_id)
    if window is None:
        raise HTTPException(status_code=404, detail="Maintenance window not found")
    if payload.name is not None:
        window.name = payload.name.strip()
    if payload.reason is not None:
        window.reason = payload.reason.strip()
    if payload.starts_at is not None:
        window.starts_at = _naive_utc(payload.starts_at)
    if payload.ends_at is not None:
        window.ends_at = _naive_utc(payload.ends_at)
    if window.ends_at <= window.starts_at:
        raise HTTPException(status_code=422, detail="End time must be after the start time")
    db.commit()
    db.refresh(window)
    devices, sites = _names(db)
    return maintenance_dict(
        window,
        window_state(window),
        devices.get(window.device_id) if window.device_id else None,
        sites.get(window.site_id) if window.site_id else None,
    )


@router.delete("/{window_id}", status_code=204, dependencies=[Depends(require_admin)])
def delete_window(window_id: int, db: Session = Depends(get_db)):
    window = db.get(MaintenanceWindow, window_id)
    if window is None:
        raise HTTPException(status_code=404, detail="Maintenance window not found")
    db.delete(window)
    db.commit()
    return Response(status_code=204)
