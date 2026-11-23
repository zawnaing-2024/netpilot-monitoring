from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user, require_admin
from ..models import Alert, Device, Site
from ..schemas import SiteCreate, SiteUpdate
from ..serializers import site_dict

router = APIRouter(prefix="/api/sites", tags=["sites"], dependencies=[Depends(get_current_user)])


def _site_stats(db: Session) -> dict[int, dict]:
    total = dict(db.query(Device.site_id, func.count(Device.id)).group_by(Device.site_id).all())
    online = dict(
        db.query(Device.site_id, func.count(Device.id))
        .filter(Device.status == "online")
        .group_by(Device.site_id)
        .all()
    )
    alerts = dict(
        db.query(Alert.site_id, func.count(Alert.id))
        .filter(Alert.status.in_(["open", "acknowledged"]))
        .group_by(Alert.site_id)
        .all()
    )
    stats: dict[int, dict] = {}
    for site_id in set(total) | set(online) | set(alerts):
        if site_id is None:
            continue
        stats[site_id] = {
            "device_count": total.get(site_id, 0),
            "online_count": online.get(site_id, 0),
            "offline_count": total.get(site_id, 0) - online.get(site_id, 0),
            "open_alerts": alerts.get(site_id, 0),
        }
    return stats


@router.get("")
def list_sites(db: Session = Depends(get_db)):
    stats = _site_stats(db)
    sites = db.query(Site).order_by(Site.name).all()
    result = []
    for site in sites:
        data = site_dict(site)
        data.update(
            stats.get(
                site.id,
                {"device_count": 0, "online_count": 0, "offline_count": 0, "open_alerts": 0},
            )
        )
        result.append(data)
    return result


@router.post("", status_code=201, dependencies=[Depends(require_admin)])
def create_site(payload: SiteCreate, db: Session = Depends(get_db)):
    if db.query(Site).filter(func.lower(Site.name) == payload.name.strip().lower()).first():
        raise HTTPException(status_code=409, detail="A site with that name already exists")
    site = Site(
        name=payload.name.strip(),
        code=payload.code.strip(),
        location=payload.location.strip(),
        description=payload.description.strip(),
    )
    db.add(site)
    db.commit()
    db.refresh(site)
    data = site_dict(site)
    data.update({"device_count": 0, "online_count": 0, "offline_count": 0, "open_alerts": 0})
    return data


@router.put("/{site_id}", dependencies=[Depends(require_admin)])
def update_site(site_id: int, payload: SiteUpdate, db: Session = Depends(get_db)):
    site = db.get(Site, site_id)
    if site is None:
        raise HTTPException(status_code=404, detail="Site not found")
    if payload.name is not None:
        name = payload.name.strip()
        duplicate = (
            db.query(Site)
            .filter(func.lower(Site.name) == name.lower(), Site.id != site_id)
            .first()
        )
        if duplicate:
            raise HTTPException(status_code=409, detail="A site with that name already exists")
        site.name = name
    if payload.code is not None:
        site.code = payload.code.strip()
    if payload.location is not None:
        site.location = payload.location.strip()
    if payload.description is not None:
        site.description = payload.description.strip()
    db.commit()
    db.refresh(site)
    data = site_dict(site)
    data.update(_site_stats(db).get(site.id, {"device_count": 0, "online_count": 0, "offline_count": 0, "open_alerts": 0}))
    return data


@router.delete("/{site_id}", dependencies=[Depends(require_admin)])
def delete_site(site_id: int, db: Session = Depends(get_db)):
    site = db.get(Site, site_id)
    if site is None:
        raise HTTPException(status_code=404, detail="Site not found")
    db.delete(site)
    db.commit()
    return {"ok": True}
