from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from ..database import get_db
from ..deps import get_current_user, require_admin
from ..models import Alert, Device, Incident, Site, utcnow
from ..schemas import IncidentUpdate
from ..serializers import alert_dict, incident_dict

router = APIRouter(prefix="/api/incidents", tags=["incidents"], dependencies=[Depends(get_current_user)])


@router.get("")
def list_incidents(
    status: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
):
    query = db.query(Incident)
    if status:
        query = query.filter(Incident.status.in_(status.split(",")))
    incidents = query.order_by(Incident.created_at.desc()).limit(limit).all()

    counts = {
        incident_id: count
        for incident_id, count in db.query(Alert.incident_id, func.count(Alert.id))
        .filter(Alert.incident_id.isnot(None))
        .group_by(Alert.incident_id)
        .all()
    }
    device_names = {d.id: d.name for d in db.query(Device).all()}
    site_names = {s.id: s.name for s in db.query(Site).all()}

    result = []
    for incident in incidents:
        data = incident_dict(incident, counts.get(incident.id, 0))
        data["device_name"] = device_names.get(incident.device_id)
        data["site_name"] = site_names.get(incident.site_id)
        result.append(data)
    return result


@router.get("/{incident_id}")
def get_incident(incident_id: int, db: Session = Depends(get_db)):
    incident = db.get(Incident, incident_id)
    if incident is None:
        raise HTTPException(status_code=404, detail="Incident not found")
    alerts = (
        db.query(Alert)
        .options(joinedload(Alert.device), joinedload(Alert.site))
        .filter(Alert.incident_id == incident.id)
        .order_by(Alert.last_seen_at.desc())
        .all()
    )
    data = incident_dict(incident, len(alerts))
    device = db.get(Device, incident.device_id) if incident.device_id else None
    site = db.get(Site, incident.site_id) if incident.site_id else None
    data["device_name"] = device.name if device else None
    data["site_name"] = site.name if site else None
    data["alerts"] = [alert_dict(alert) for alert in alerts]
    return data


@router.patch("/{incident_id}", dependencies=[Depends(require_admin)])
def update_incident(incident_id: int, payload: IncidentUpdate, db: Session = Depends(get_db)):
    incident = db.get(Incident, incident_id)
    if incident is None:
        raise HTTPException(status_code=404, detail="Incident not found")
    incident.status = payload.status
    incident.updated_at = utcnow()
    if payload.status == "resolved":
        incident.resolved_at = utcnow()
        alerts = (
            db.query(Alert)
            .filter(Alert.incident_id == incident.id, Alert.status.in_(["open", "acknowledged"]))
            .all()
        )
        for alert in alerts:
            alert.status = "resolved"
            alert.resolved_at = utcnow()
    else:
        incident.resolved_at = None
    db.commit()
    db.refresh(incident)
    count = db.query(Alert).filter(Alert.incident_id == incident.id).count()
    data = incident_dict(incident, count)
    device = db.get(Device, incident.device_id) if incident.device_id else None
    site = db.get(Site, incident.site_id) if incident.site_id else None
    data["device_name"] = device.name if device else None
    data["site_name"] = site.name if site else None
    return data
