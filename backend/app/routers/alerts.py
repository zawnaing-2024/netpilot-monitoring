from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session, joinedload

from ..database import get_db
from ..deps import get_current_user, require_alert_manage
from ..models import Alert, utcnow
from ..schemas import AlertAction
from ..serializers import alert_dict

router = APIRouter(prefix="/api/alerts", tags=["alerts"], dependencies=[Depends(get_current_user)])


@router.get("")
def list_alerts(
    status: str | None = Query(default=None),
    severity: str | None = None,
    device_id: int | None = None,
    site_id: int | None = None,
    limit: int = Query(default=200, ge=1, le=500),
    db: Session = Depends(get_db),
):
    query = db.query(Alert).options(joinedload(Alert.device), joinedload(Alert.site))
    if status:
        query = query.filter(Alert.status.in_(status.split(",")))
    if severity:
        query = query.filter(Alert.severity == severity)
    if device_id:
        query = query.filter(Alert.device_id == device_id)
    if site_id:
        query = query.filter(Alert.site_id == site_id)
    alerts = query.order_by(Alert.last_seen_at.desc()).limit(limit).all()
    return [alert_dict(alert) for alert in alerts]


@router.post("/{alert_id}/acknowledge", dependencies=[Depends(require_alert_manage)])
def acknowledge(alert_id: int, _payload: AlertAction | None = None, db: Session = Depends(get_db)):
    alert = db.get(Alert, alert_id)
    if alert is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    if alert.status == "resolved":
        raise HTTPException(status_code=409, detail="Alert is already resolved")
    alert.status = "acknowledged"
    alert.acknowledged_at = utcnow()
    db.commit()
    db.refresh(alert)
    return alert_dict(alert)


@router.post("/{alert_id}/resolve", dependencies=[Depends(require_alert_manage)])
def resolve(alert_id: int, db: Session = Depends(get_db)):
    alert = db.get(Alert, alert_id)
    if alert is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    if alert.status != "resolved":
        alert.status = "resolved"
        alert.resolved_at = utcnow()
        if alert.incident_id:
            from ..models import Incident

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
                if incident:
                    incident.status = "resolved"
                    incident.resolved_at = utcnow()
                    incident.updated_at = utcnow()
        db.commit()
    db.refresh(alert)
    return alert_dict(alert)
