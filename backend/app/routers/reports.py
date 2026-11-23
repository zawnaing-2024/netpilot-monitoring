from datetime import date, timedelta

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user
from ..services.reports import alert_csv, build_report, report_csv

router = APIRouter(prefix="/api/reports", tags=["reports"], dependencies=[Depends(get_current_user)])


def _day(day: date | None) -> date:
    return day or (date.today() - timedelta(days=1))


@router.get("/daily")
def daily_report(
    day: date | None = Query(default=None),
    days: int = Query(default=1, ge=1, le=31),
    db: Session = Depends(get_db),
):
    return build_report(db, _day(day), days)


@router.get("/daily.csv")
def daily_report_csv(
    day: date | None = Query(default=None),
    days: int = Query(default=1, ge=1, le=31),
    db: Session = Depends(get_db),
):
    start = _day(day)
    report = build_report(db, start, days)
    filename = f"netpilot-report-{start.isoformat()}"
    if days > 1:
        filename += f"-{days}d"
    return Response(
        content=report_csv(report),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}.csv"'},
    )


@router.get("/alerts.csv")
def alert_history_csv(
    day: date | None = Query(default=None),
    days: int = Query(default=1, ge=1, le=31),
    db: Session = Depends(get_db),
):
    start = _day(day)
    filename = f"netpilot-alerts-{start.isoformat()}"
    if days > 1:
        filename += f"-{days}d"
    return Response(
        content=alert_csv(db, start, days),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}.csv"'},
    )
