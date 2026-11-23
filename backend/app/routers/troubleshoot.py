from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user
from ..models import Device, Diagnosis, Site, User
from ..schemas import TroubleshootRequest
from ..serializers import diagnosis_dict
from ..services.troubleshoot import analyze

router = APIRouter(prefix="/api/troubleshoot", tags=["troubleshoot"])


@router.post("/analyze")
def run_analysis(
    payload: TroubleshootRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if payload.scope_type == "device":
        if payload.device_id is None or db.get(Device, payload.device_id) is None:
            raise HTTPException(status_code=400, detail="A valid device is required for device scope")
    elif payload.scope_type == "site":
        if payload.site_id is None or db.get(Site, payload.site_id) is None:
            raise HTTPException(status_code=400, detail="A valid site is required for site scope")

    return analyze(
        db,
        question=payload.question,
        scope_type=payload.scope_type,
        site_id=payload.site_id,
        device_id=payload.device_id,
        username=current_user.username,
    )


@router.get("/history")
def history(
    limit: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    rows = db.query(Diagnosis).order_by(Diagnosis.created_at.desc()).limit(limit).all()
    return [diagnosis_dict(row) for row in rows]


@router.get("/history/{diagnosis_id}")
def history_detail(
    diagnosis_id: int,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    row = db.get(Diagnosis, diagnosis_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Diagnosis not found")
    return diagnosis_dict(row)
