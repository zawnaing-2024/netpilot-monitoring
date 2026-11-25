"""Deliver alert notifications to Telegram and email.

Sending happens on a small background pool so router polling is never blocked.
Secrets are decrypted from the settings store only when a message is about to go out.
"""

import smtplib
from concurrent.futures import ThreadPoolExecutor
from email.message import EmailMessage

import httpx
from sqlalchemy.orm import Session

from ..database import SessionLocal
from ..models import Alert, Device, Site, User
from ..settings_service import reveal_notifications
from . import bilingual
from .maintenance import active_window

TELEGRAM_API = "https://api.telegram.org"
NOTIFY_RULES = {
    "device_unreachable",
    "cpu_high",
    "memory_high",
    "interface_down",
    "fiber_rx_loss",
    "fiber_rx_low",
    "fiber_tx_fault",
    "upstream_degraded",
    "link_utilization",
    "link_capacity_exceeded",
}
RECOVERY_RULES = {"device_unreachable", "interface_down", "upstream_degraded", "link_capacity_exceeded"}

_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="netpilot-notify")


class NotificationError(RuntimeError):
    pass


def with_portal_recipients(db: Session, cfg: dict) -> dict:
    """Merge every portal account's email into smtp_to when email_all_users is on."""
    if not cfg.get("email_all_users"):
        return cfg
    recipients = [part.strip() for part in (cfg.get("smtp_to") or "").split(",") if part.strip()]
    seen = {part.lower() for part in recipients}
    for user in db.query(User).filter(User.email != "").all():
        email = (user.email or "").strip()
        if email and email.lower() not in seen:
            recipients.append(email)
            seen.add(email.lower())
    return {**cfg, "smtp_to": ", ".join(recipients)}


def _submit(alert_id, recovery: bool) -> None:
    try:
        _executor.submit(_deliver, int(alert_id), recovery)
    except (KeyError, TypeError, RuntimeError):
        pass


def queue_alert_events(created: list[dict] | None, resolved: list[dict] | None = None) -> None:
    """Queue outbound messages for every notable alert on any router, plus recoveries."""
    for item in created or []:
        if item.get("rule") in NOTIFY_RULES:
            _submit(item.get("id"), False)
    for item in resolved or []:
        if item.get("rule") in RECOVERY_RULES:
            _submit(item.get("id"), True)


def send_test_notifications(db: Session) -> dict:
    cfg = with_portal_recipients(db, reveal_notifications(db))
    if not cfg.get("enabled"):
        return {
            "ok": False,
            "results": [{"channel": "config", "ok": False, "detail": "Notifications are disabled."}],
        }
    subject = "NetPilot test notification"
    text = "Telegram and email delivery are configured correctly."
    text = f"{text}\n\n{bilingual.block('Test notification', bilingual.test_summary())}"
    results = []
    if cfg.get("telegram_enabled"):
        try:
            _send_telegram(cfg, subject, text)
            results.append({"channel": "telegram", "ok": True, "detail": "Test message delivered."})
        except NotificationError as exc:
            results.append({"channel": "telegram", "ok": False, "detail": str(exc)})
        site_names = {str(site.id): site.name for site in db.query(Site).all()}
        for key, chat in (cfg.get("telegram_site_chats") or {}).items():
            label = site_names.get(str(key), f"site {key}")
            site_text = f"Alerts for {label} will be sent to this group."
            site_text = (
                f"{site_text}\n\n"
                f"{bilingual.block('Site test notification', bilingual.test_summary(label))}"
            )
            try:
                _send_telegram(
                    cfg,
                    f"{subject} — {label}",
                    site_text,
                    chat_id=chat,
                )
                results.append(
                    {
                        "channel": f"telegram · {label}",
                        "ok": True,
                        "detail": f"Test message delivered to {chat}.",
                    }
                )
            except NotificationError as exc:
                results.append({"channel": f"telegram · {label}", "ok": False, "detail": str(exc)})
    if cfg.get("email_enabled"):
        try:
            _send_email(cfg, subject, text)
            results.append({"channel": "email", "ok": True, "detail": "Test email delivered."})
        except NotificationError as exc:
            results.append({"channel": "email", "ok": False, "detail": str(exc)})
    if not results:
        results.append({"channel": "config", "ok": False, "detail": "No notification channel is enabled."})
    return {"ok": all(item["ok"] for item in results), "results": results}


def _telegram_chat_for(cfg: dict, device: Device | None) -> str:
    """Site-specific Telegram group, falling back to the default chat."""
    chats = cfg.get("telegram_site_chats") or {}
    if device is not None and device.site_id is not None:
        chat = str(chats.get(str(device.site_id), "")).strip()
        if chat:
            return chat
    return (cfg.get("telegram_chat_id") or "").strip()


def _deliver(alert_id: int, recovery: bool = False) -> None:
    db = SessionLocal()
    try:
        alert = db.get(Alert, alert_id)
        if alert is None:
            return
        if not recovery and alert.status == "suppressed":
            return
        device = db.get(Device, alert.device_id) if alert.device_id else None
        if device is not None and active_window(db, device) is not None:
            return
        cfg = with_portal_recipients(db, reveal_notifications(db))
        if not cfg.get("enabled"):
            return
        subject, text = (
            compose_recovery(alert, device)
            if recovery
            else compose_alert(alert, device)
        )
        if cfg.get("telegram_enabled"):
            try:
                _send_telegram(cfg, subject, text, chat_id=_telegram_chat_for(cfg, device))
            except NotificationError as exc:
                print(f"[notify] telegram failed: {exc}")
        if cfg.get("email_enabled"):
            try:
                _send_email(cfg, subject, text)
            except NotificationError as exc:
                print(f"[notify] email failed: {exc}")
    except Exception as exc:  # keep the poller and executor healthy
        print(f"[notify] delivery crashed: {type(exc).__name__}")
    finally:
        db.close()


def _fingerprint_parts(alert: Alert) -> tuple[str, str]:
    parts = alert.fingerprint.split(":", 2)
    port = parts[2] if len(parts) > 2 else ""
    if alert.rule == "upstream_degraded":
        label = "Target"
    elif alert.rule in ("link_utilization", "link_capacity_exceeded"):
        label = "Link"
    else:
        label = "Port"
    return port, label


def compose_alert(alert: Alert, device: Device | None, burmese: bool = True) -> tuple[str, str]:
    port, port_label = _fingerprint_parts(alert)
    subject = f"[{alert.severity.upper()}] {alert.title}"
    lines = [alert.title, "", f"Severity: {alert.severity}"]
    if device is not None:
        lines.append(f"Device: {device.name} ({device.host})")
    if port:
        lines.append(f"{port_label}: {port}")
    detected = alert.created_at.strftime("%Y-%m-%d %H:%M")
    lines.extend(["", alert.message, "", f"Detected: {detected} UTC"])
    lines.append("NetPilot AI")
    text = "\n".join(lines)
    if burmese:
        title = bilingual.alert_title_my(alert, device, port)
        message = bilingual.alert_message_my(alert, device, port)
        text = f"{text}\n\n{bilingual.block(title, message)}"
    return subject, text


def _recovery_title(alert: Alert) -> str:
    if alert.rule == "interface_down":
        return alert.title.replace(" is down", " is up")
    if alert.rule == "device_unreachable":
        return alert.title.replace(" is unreachable", " is reachable again")
    if alert.rule == "upstream_degraded":
        return alert.title.replace(" degraded", " recovered")
    if alert.rule == "link_capacity_exceeded":
        return alert.title.split(" — ")[0].replace(
            " over purchased capacity", " back within purchased capacity"
        )
    return f"Resolved: {alert.title}"


def compose_recovery(alert: Alert, device: Device | None, burmese: bool = True) -> tuple[str, str]:
    port, port_label = _fingerprint_parts(alert)
    title = _recovery_title(alert)
    subject = f"[RECOVERED] {title}"
    lines = [title, "", "The condition has cleared."]
    if device is not None:
        lines.append(f"Device: {device.name} ({device.host})")
    if port:
        lines.append(f"{port_label}: {port}")
    resolved_at = alert.resolved_at or alert.last_seen_at
    recovered = resolved_at.strftime("%Y-%m-%d %H:%M") if resolved_at is not None else None
    if recovered:
        lines.extend(["", f"Recovered: {recovered} UTC"])
    lines.append("NetPilot AI")
    text = "\n".join(lines)
    if burmese:
        local_title = bilingual.recovery_title_my(alert, device, port)
        local_message = bilingual.recovery_message_my(alert, port)
        text = f"{text}\n\n{bilingual.block(local_title, local_message)}"
    return subject, text


def _send_telegram(cfg: dict, subject: str, text: str, chat_id: str | None = None) -> None:
    token = (cfg.get("telegram_bot_token") or "").strip()
    target = (chat_id or cfg.get("telegram_chat_id") or "").strip()
    if not token or not target:
        raise NotificationError("Telegram bot token or chat ID is missing.")
    try:
        response = httpx.post(
            f"{TELEGRAM_API}/bot{token}/sendMessage",
            json={"chat_id": target, "text": f"{subject}\n\n{text}", "disable_web_page_preview": True},
            timeout=10.0,
        )
    except httpx.HTTPError as exc:
        raise NotificationError(f"Telegram request failed ({type(exc).__name__}).") from None
    if response.status_code >= 400:
        detail = ""
        try:
            detail = str(response.json().get("description", ""))
        except ValueError:
            detail = ""
        message = f"Telegram API returned HTTP {response.status_code}"
        raise NotificationError(f"{message}: {detail}" if detail else message)


def discover_telegram_chats(cfg: dict) -> list[dict]:
    """Recent chats the bot has seen, so group IDs can be copied into the site map."""
    token = (cfg.get("telegram_bot_token") or "").strip()
    if not token:
        raise NotificationError("Telegram bot token is missing.")
    try:
        response = httpx.get(
            f"{TELEGRAM_API}/bot{token}/getUpdates",
            params={"limit": 100, "timeout": 0},
            timeout=10.0,
        )
    except httpx.HTTPError as exc:
        raise NotificationError(f"Telegram request failed ({type(exc).__name__}).") from None
    if response.status_code >= 400:
        detail = ""
        try:
            detail = str(response.json().get("description", ""))
        except ValueError:
            detail = ""
        message = f"Telegram API returned HTTP {response.status_code}"
        raise NotificationError(f"{message}: {detail}" if detail else message)
    try:
        updates = response.json().get("result", [])
    except ValueError:
        raise NotificationError("Telegram returned an unreadable response.") from None
    chats: dict[str, dict] = {}
    for update in updates if isinstance(updates, list) else []:
        for key in ("message", "edited_message", "channel_post", "my_chat_member", "chat_member"):
            payload = update.get(key)
            if not isinstance(payload, dict):
                continue
            chat = payload.get("chat")
            if not isinstance(chat, dict) or chat.get("id") is None:
                continue
            name = chat.get("title") or " ".join(
                part for part in (chat.get("first_name"), chat.get("last_name")) if part
            )
            chats[str(chat["id"])] = {
                "id": str(chat["id"]),
                "title": name or chat.get("username") or "",
                "type": chat.get("type") or "",
            }
    return sorted(chats.values(), key=lambda item: item["title"].lower())


def _send_email(cfg: dict, subject: str, text: str) -> None:
    host = (cfg.get("smtp_host") or "").strip()
    sender = _header(cfg.get("smtp_from") or "")
    recipients = [_header(part) for part in (cfg.get("smtp_to") or "").split(",") if part.strip()]
    if not host or not sender or not recipients:
        raise NotificationError("SMTP host, sender and at least one recipient are required.")
    port = int(cfg.get("smtp_port") or 587)

    message = EmailMessage()
    message["Subject"] = _header(subject)
    message["From"] = sender
    message["To"] = ", ".join(recipients)
    message.set_content(text)

    try:
        if port == 465:
            client = smtplib.SMTP_SSL(host, port, timeout=10)
        else:
            client = smtplib.SMTP(host, port, timeout=10)
        try:
            if port != 465 and cfg.get("smtp_tls", True):
                client.starttls()
            username = (cfg.get("smtp_username") or "").strip()
            if username:
                client.login(username, cfg.get("smtp_password") or "")
            client.send_message(message)
        finally:
            try:
                client.quit()
            except smtplib.SMTPException:
                pass
    except (smtplib.SMTPException, OSError) as exc:
        raise NotificationError(f"SMTP delivery failed ({type(exc).__name__}): {exc}") from None


def _header(value: str) -> str:
    return value.replace("\r", "").replace("\n", "").strip()
