from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..deps import get_current_user, require_admin, require_settings_manage
from ..models import User
from ..schemas import NotificationSettings, PermissionMatrix, ReportSettings, ThresholdSettings
from ..services.notifications import (
    NotificationError,
    discover_telegram_chats,
    send_test_notifications,
)
from ..settings_service import (
    AI_SETTINGS,
    get_permissions,
    get_reports,
    get_setting,
    get_thresholds,
    masked_notifications,
    reveal_notifications,
    save_notifications,
    save_permissions,
    save_reports,
    save_thresholds,
)

router = APIRouter(prefix="/api/settings", tags=["settings"], dependencies=[Depends(get_current_user)])


@router.get("")
def get_settings(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    ai_config = get_setting(db, "ai", AI_SETTINGS)
    payload = {
        "thresholds": get_thresholds(db),
        "notifications": masked_notifications(db),
        "reports": get_reports(db),
        "permissions": get_permissions(db),
        "ai": {
            "provider": ai_config.get("provider", "none"),
            "model": ai_config.get("model", ""),
            "enabled": bool(ai_config.get("enabled")),
            "note": (
                "The troubleshooting engine currently runs fully locally with heuristic analysis. "
                "No prompt or telemetry leaves this server."
            ),
        },
        "app": {
            "name": settings.app_name,
            "version": "0.1.0",
            "poll_tick_seconds": settings.poll_tick_seconds,
        },
    }
    if user.role != "admin":
        for key in ("permissions", "reports", "ai", "app"):
            payload.pop(key)
    return payload


@router.put("/thresholds", dependencies=[Depends(require_settings_manage)])
def update_thresholds(payload: ThresholdSettings, db: Session = Depends(get_db)):
    if payload.cpu_warning > payload.cpu_critical:
        raise HTTPException(status_code=422, detail="CPU warning threshold must be below the critical threshold")
    if payload.memory_warning > payload.memory_critical:
        raise HTTPException(
            status_code=422, detail="Memory warning threshold must be below the critical threshold"
        )
    if payload.fiber_rx_warning_dbm <= payload.fiber_rx_critical_dbm:
        raise HTTPException(
            status_code=422,
            detail="Fiber RX warning must be above (less negative than) the critical threshold",
        )
    if payload.link_util_warning_pct >= payload.link_util_critical_pct:
        raise HTTPException(
            status_code=422, detail="Link utilization warning must be below the critical threshold"
        )
    return {"thresholds": save_thresholds(db, payload.model_dump())}


@router.put("/notifications", dependencies=[Depends(require_settings_manage)])
def update_notifications(
    payload: NotificationSettings,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    values = payload.model_dump()
    values["telegram_site_chats"] = {
        str(key): str(chat).strip()
        for key, chat in values.get("telegram_site_chats", {}).items()
        if str(key).isdigit() and str(chat).strip()
    }
    if user.role != "admin":
        values["email_all_users"] = bool(reveal_notifications(db).get("email_all_users"))
    for field in ("telegram_chat_id", "smtp_host", "smtp_username", "smtp_from", "smtp_to"):
        values[field] = values[field].strip()
    if values["enabled"]:
        if not values["telegram_enabled"] and not values["email_enabled"]:
            raise HTTPException(status_code=422, detail="Enable at least one notification channel")
        if values["telegram_enabled"]:
            current = reveal_notifications(db)
            token = values["telegram_bot_token"].strip() or current.get("telegram_bot_token", "")
            if not token or not values["telegram_chat_id"]:
                raise HTTPException(status_code=422, detail="Telegram bot token and chat ID are required")
        if values["email_enabled"]:
            recipients = [part for part in values["smtp_to"].split(",") if part.strip()]
            if (
                not values["smtp_host"]
                or not values["smtp_from"]
                or (not recipients and not values["email_all_users"])
            ):
                raise HTTPException(
                    status_code=422,
                    detail="SMTP host, sender and a recipient (or every portal user) are required",
                )
    return {"notifications": save_notifications(db, values)}


@router.put("/reports", dependencies=[Depends(require_admin)])
def update_reports(payload: ReportSettings, db: Session = Depends(get_db)):
    values = payload.model_dump()
    values["recipients"] = values["recipients"].strip()
    values["last_sent"] = get_reports(db).get("last_sent", "")
    if values["bandwidth_telegram"]:
        if not values["bandwidth_half_hourly"] and not values["bandwidth_hourly"]:
            raise HTTPException(status_code=422, detail="Choose the 30-minute report, the hourly report, or both")
        notify_cfg = reveal_notifications(db)
        if not (
            notify_cfg.get("enabled")
            and notify_cfg.get("telegram_enabled")
            and (notify_cfg.get("telegram_bot_token") or "").strip()
            and (notify_cfg.get("telegram_chat_id") or "").strip()
        ):
            raise HTTPException(
                status_code=422,
                detail="Enable Telegram in Notifications before turning on bandwidth reports",
            )
    return {"reports": save_reports(db, values)}


@router.put("/permissions", dependencies=[Depends(require_admin)])
def update_permissions(payload: PermissionMatrix, db: Session = Depends(get_db)):
    return {"permissions": save_permissions(db, payload.model_dump())}


@router.get(
    "/notifications/telegram/chats",
    dependencies=[Depends(require_settings_manage)],
)
def telegram_chats(db: Session = Depends(get_db)):
    try:
        chats = discover_telegram_chats(reveal_notifications(db))
    except NotificationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"chats": chats}


@router.post("/notifications/test", dependencies=[Depends(require_admin)])
def test_notifications(db: Session = Depends(get_db)):
    return send_test_notifications(db)
