import json

from sqlalchemy.orm import Session

from .models import Setting, utcnow
from .security import decrypt_secret, encrypt_secret

DEFAULT_THRESHOLDS = {
    "cpu_warning": 85.0,
    "cpu_critical": 95.0,
    "memory_warning": 90.0,
    "memory_critical": 97.0,
    "alert_on_interface_down": True,
    "alert_on_interface_errors": True,
    "alert_on_fiber_power": True,
    "fiber_rx_warning_dbm": -20.0,
    "fiber_rx_critical_dbm": -27.0,
    "offline_after_failures": 2,
    "alert_on_link_utilization": True,
    "link_util_warning_pct": 70.0,
    "link_util_critical_pct": 90.0,
}

DEFAULT_NOTIFICATIONS = {
    "enabled": False,
    "telegram_enabled": False,
    "telegram_bot_token": "",
    "telegram_chat_id": "",
    "telegram_site_chats": {},
    "email_enabled": False,
    "smtp_host": "",
    "smtp_port": 587,
    "smtp_username": "",
    "smtp_password": "",
    "smtp_from": "",
    "smtp_to": "",
    "email_all_users": False,
    "smtp_tls": True,
}

NOTIFICATION_SECRETS = ("telegram_bot_token", "smtp_password")

AI_SETTINGS = {
    "provider": "none",
    "base_url": "",
    "model": "",
    "enabled": False,
}

DEFAULT_REPORTS = {
    "enabled": False,
    "frequency": "daily",
    "hour_utc": 7,
    "recipients": "",
    "last_sent": "",
    "bandwidth_telegram": False,
    "bandwidth_half_hourly": True,
    "bandwidth_hourly": True,
}

PERMISSION_ROLES = ("operator", "networkadmin", "viewer")

PERMISSION_IDS = (
    "dashboard",
    "noc",
    "sites",
    "devices",
    "upstream",
    "alerts",
    "incidents",
    "maintenance",
    "troubleshoot",
    "reports",
    "devices_manage",
    "noc_board_manage",
    "settings",
    "settings_manage",
    "alerts_manage",
)

DEFAULT_PERMISSIONS = {
    "operator": {
        key: key not in ("dashboard", "devices_manage", "noc_board_manage", "settings_manage")
        for key in PERMISSION_IDS
    },
    "networkadmin": {
        key: key not in ("dashboard", "alerts_manage") for key in PERMISSION_IDS
    },
    "viewer": {
        key: key
        not in (
            "dashboard",
            "settings",
            "settings_manage",
            "devices_manage",
            "noc_board_manage",
            "alerts_manage",
        )
        for key in PERMISSION_IDS
    },
}


def get_setting(db: Session, key: str, default):
    row = db.get(Setting, key)
    if row is None:
        return default
    try:
        return json.loads(row.value_json)
    except (TypeError, ValueError):
        return default


def set_setting(db: Session, key: str, value) -> None:
    row = db.get(Setting, key)
    payload = json.dumps(value)
    if row is None:
        db.add(Setting(key=key, value_json=payload, updated_at=utcnow()))
    else:
        row.value_json = payload
        row.updated_at = utcnow()
    db.commit()


def get_thresholds(db: Session) -> dict:
    stored = get_setting(db, "thresholds", {})
    return {**DEFAULT_THRESHOLDS, **(stored if isinstance(stored, dict) else {})}


def save_thresholds(db: Session, values: dict) -> dict:
    merged = {**DEFAULT_THRESHOLDS, **values}
    set_setting(db, "thresholds", merged)
    return merged


def get_notifications(db: Session) -> dict:
    stored = get_setting(db, "notifications", {})
    return {**DEFAULT_NOTIFICATIONS, **(stored if isinstance(stored, dict) else {})}


def reveal_notifications(db: Session) -> dict:
    cfg = get_notifications(db)
    for field in NOTIFICATION_SECRETS:
        cfg[field] = decrypt_secret(cfg.get(field) or "")
    return cfg


def masked_notifications(db: Session) -> dict:
    cfg = get_notifications(db)
    masked = {key: value for key, value in cfg.items() if key not in NOTIFICATION_SECRETS}
    masked["telegram_bot_token"] = ""
    masked["telegram_bot_token_set"] = bool(cfg.get("telegram_bot_token"))
    masked["smtp_password"] = ""
    masked["smtp_password_set"] = bool(cfg.get("smtp_password"))
    return masked


def get_reports(db: Session) -> dict:
    stored = get_setting(db, "reports", {})
    return {**DEFAULT_REPORTS, **(stored if isinstance(stored, dict) else {})}


def save_reports(db: Session, values: dict) -> dict:
    merged = {**DEFAULT_REPORTS, **values}
    set_setting(db, "reports", merged)
    return merged


def save_notifications(db: Session, values: dict) -> dict:
    merged = {**DEFAULT_NOTIFICATIONS, **get_notifications(db)}
    for key, value in values.items():
        if key in NOTIFICATION_SECRETS:
            if isinstance(value, str) and value.strip():
                merged[key] = encrypt_secret(value.strip())
        else:
            merged[key] = value
    set_setting(db, "notifications", merged)
    return masked_notifications(db)


def get_permissions(db: Session) -> dict:
    stored = get_setting(db, "permissions", {})
    matrix = {}
    for role in PERMISSION_ROLES:
        role_values = stored.get(role) if isinstance(stored, dict) else None
        if not isinstance(role_values, dict):
            role_values = {}
        matrix[role] = {
            key: bool(role_values.get(key, DEFAULT_PERMISSIONS[role][key])) for key in PERMISSION_IDS
        }
    return matrix


def save_permissions(db: Session, values: dict) -> dict:
    matrix = {}
    for role in PERMISSION_ROLES:
        source = values.get(role) if isinstance(values, dict) else None
        if not isinstance(source, dict):
            source = {}
        matrix[role] = {
            key: bool(source.get(key, DEFAULT_PERMISSIONS[role][key])) for key in PERMISSION_IDS
        }
    set_setting(db, "permissions", matrix)
    return matrix


def effective_permissions(db: Session, role: str) -> dict:
    if role == "admin":
        return {key: True for key in PERMISSION_IDS}
    return get_permissions(db).get(role, {key: False for key in PERMISSION_IDS})


def ensure_defaults(db: Session) -> None:
    if db.get(Setting, "thresholds") is None:
        set_setting(db, "thresholds", DEFAULT_THRESHOLDS)
    if db.get(Setting, "ai") is None:
        set_setting(db, "ai", AI_SETTINGS)
    if db.get(Setting, "notifications") is None:
        set_setting(db, "notifications", DEFAULT_NOTIFICATIONS)
    if db.get(Setting, "reports") is None:
        set_setting(db, "reports", DEFAULT_REPORTS)
    if db.get(Setting, "permissions") is None:
        set_setting(db, "permissions", DEFAULT_PERMISSIONS)
