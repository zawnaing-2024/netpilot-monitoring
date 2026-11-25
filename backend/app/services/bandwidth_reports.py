"""Periodic upstream bandwidth summaries for Telegram.

A 30-minute window runs at :30 and a 60-minute window at :00, so a NOC chat
receives one snapshot every half hour. Routers are grouped by the same
per-site Telegram chats used for alerts, falling back to the default chat.
"""

from datetime import datetime, timedelta

from sqlalchemy import func
from sqlalchemy.orm import Session

from ..models import Device, Interface, InterfaceMetric, UpstreamProbe, utcnow
from ..settings_service import reveal_notifications
from . import notifications, upstream, upstream_monitor

TELEGRAM_CHUNK = 3800


def _fmt_bps(value: float | None) -> str:
    value = float(value or 0)
    if value >= 1e9:
        return f"{value / 1e9:.2f} Gbps"
    if value >= 1e6:
        return f"{value / 1e6:.1f} Mbps"
    if value >= 1e3:
        return f"{value / 1e3:.1f} Kbps"
    return f"{value:.0f} bps"


def _fmt_pct(value: float | None) -> str:
    return f"{value:.1f}%" if value is not None else "n/a"


def _pct(value: float | None, capacity: int) -> float | None:
    if not capacity:
        return None
    return round(float(value or 0) / capacity * 100, 1)


def _probe_summary(db: Session, device_id: int, start: datetime, end: datetime) -> dict | None:
    sent, received, avg_rtt = (
        db.query(
            func.coalesce(func.sum(UpstreamProbe.sent), 0),
            func.coalesce(func.sum(UpstreamProbe.received), 0),
            func.avg(UpstreamProbe.avg_rtt_ms),
        )
        .filter(
            UpstreamProbe.device_id == device_id,
            UpstreamProbe.ts >= start,
            UpstreamProbe.ts < end,
        )
        .one()
    )
    sent = int(sent or 0)
    if not sent:
        return None
    received = int(received or 0)
    return {
        "sent": sent,
        "received": received,
        "loss_pct": round(max(sent - received, 0) / sent * 100, 1),
        "avg_rtt_ms": round(float(avg_rtt), 1) if avg_rtt is not None else None,
    }


def _link_row(
    db: Session,
    device_id: int,
    entry: dict,
    start: datetime,
    end: datetime,
) -> dict | None:
    iface = (
        db.query(Interface)
        .filter(Interface.device_id == device_id, Interface.name == entry["interface"])
        .first()
    )
    if iface is None:
        return None
    purchased = float(entry.get("purchased_mbps") or 0)
    capacity = int(purchased * 1_000_000) or int(iface.speed_bps or 0)
    avg_rx, avg_tx, peak_rx, peak_tx, samples = (
        db.query(
            func.avg(InterfaceMetric.rx_bps),
            func.avg(InterfaceMetric.tx_bps),
            func.max(InterfaceMetric.rx_bps),
            func.max(InterfaceMetric.tx_bps),
            func.count(InterfaceMetric.id),
        )
        .filter(
            InterfaceMetric.device_id == device_id,
            InterfaceMetric.interface_name == entry["interface"],
            InterfaceMetric.ts >= start,
            InterfaceMetric.ts < end,
        )
        .one()
    )
    samples = int(samples or 0)
    rx_bps = float(iface.rx_bps or 0)
    tx_bps = float(iface.tx_bps or 0)
    return {
        "interface": entry["interface"],
        "role": entry.get("role") or "",
        "running": bool(iface.running and not iface.disabled),
        "purchased_mbps": purchased or None,
        "capacity_bps": capacity or None,
        "rx_bps": round(rx_bps, 1),
        "tx_bps": round(tx_bps, 1),
        "utilization_pct": _pct(max(rx_bps, tx_bps), capacity),
        "avg_rx_bps": round(float(avg_rx), 1) if samples and avg_rx is not None else None,
        "avg_tx_bps": round(float(avg_tx), 1) if samples and avg_tx is not None else None,
        "peak_rx_bps": round(float(peak_rx), 1) if samples and peak_rx is not None else None,
        "peak_tx_bps": round(float(peak_tx), 1) if samples and peak_tx is not None else None,
        "peak_utilization_pct": (
            _pct(max(float(peak_rx or 0), float(peak_tx or 0)), capacity) if samples else None
        ),
        "samples": samples,
    }


def _device_row(db: Session, device: Device, start: datetime, end: datetime) -> dict:
    row = {
        "device_id": device.id,
        "name": device.name,
        "status": device.status,
        "site_id": device.site_id,
        "site_name": device.site.name if device.site else "",
        "links": [],
        "probes": None,
    }
    if device.status != "online":
        return row
    config = upstream_monitor.config_values(upstream_monitor.get_config(db, device.id))
    try:
        detection = upstream.detect(db, device)
    except Exception:  # route lookups can fail on a flaky router; configured links still report
        detection = {"candidates": [], "primary": None}
    entries = upstream_monitor.link_entries(db, device, detection, config)
    for entry in entries:
        if not entry.get("monitored"):
            continue
        link = _link_row(db, device.id, entry, start, end)
        if link is not None:
            row["links"].append(link)
    row["probes"] = _probe_summary(db, device.id, start, end)
    return row


def build_report(db: Session, window_minutes: int, now: datetime | None = None) -> dict:
    end = now or utcnow()
    start = end - timedelta(minutes=window_minutes)
    devices = db.query(Device).filter(Device.enabled.is_(True)).order_by(Device.name).all()
    rows = [_device_row(db, device, start, end) for device in devices]
    links = [link for row in rows for link in row["links"]]
    return {
        "window_minutes": window_minutes,
        "start": start.isoformat() + "Z",
        "end": end.isoformat() + "Z",
        "totals": {
            "routers": len(rows),
            "online": sum(1 for row in rows if row["status"] == "online"),
            "links": len(links),
            "rx_bps": round(sum(link["rx_bps"] for link in links), 1),
            "tx_bps": round(sum(link["tx_bps"] for link in links), 1),
        },
        "devices": rows,
    }


def _link_lines(link: dict, window_minutes: int) -> list[str]:
    capacity = (
        f"{_fmt_bps(link['purchased_mbps'] * 1e6)} purchased"
        if link["purchased_mbps"]
        else (f"{_fmt_bps(link['capacity_bps'])} link" if link["capacity_bps"] else "capacity မသိ")
    )
    state = "" if link["running"] else " · not running (ပိတ်ထားသည်)"
    peak_usage = f"{_fmt_pct(link['peak_utilization_pct'])} of capacity"
    lines = [
        f"  {link['interface']} · {capacity}{state}",
        f"    now (လက်ရှိ)  down {_fmt_bps(link['rx_bps'])} ({_fmt_pct(link['utilization_pct'])})"
        f" · up {_fmt_bps(link['tx_bps'])}",
    ]
    if link["samples"]:
        lines.append(
            f"    {window_minutes}m avg (ပျမ်းမျှ)  down {_fmt_bps(link['avg_rx_bps'])}"
            f" · up {_fmt_bps(link['avg_tx_bps'])}"
        )
        lines.append(
            f"    {window_minutes}m peak (အမြင့်ဆုံး)  down {_fmt_bps(link['peak_rx_bps'])}"
            f" · up {_fmt_bps(link['peak_tx_bps'])}"
            f" · {peak_usage}"
        )
    else:
        lines.append("    ဤ window အတွင်း sample မရှိပါ")
    return lines


def _device_lines(device: dict, window_minutes: int) -> list[str]:
    lines = [f"{device['name']} · {device['status']}"]
    if device["status"] != "online":
        lines.append("  router offline ဖြစ်နေသောကြောင့် bandwidth data မရှိပါ")
        return lines
    if not device["links"]:
        lines.append("  upstream link မတွေ့ပါ")
    for link in device["links"]:
        lines.extend(_link_lines(link, window_minutes))
    probes = device.get("probes")
    if probes:
        rtt = f"{probes['avg_rtt_ms']:.1f} ms" if probes["avg_rtt_ms"] is not None else "n/a"
        lines.append(f"    probes  loss {probes['loss_pct']:.1f}% · avg RTT {rtt}")
    return lines


def compose_message(report: dict, devices: list[dict]) -> str:
    start = datetime.fromisoformat(report["start"].rstrip("Z"))
    end = datetime.fromisoformat(report["end"].rstrip("Z"))
    links = [link for device in devices for link in device["links"]]
    rx = sum(link["rx_bps"] for link in links)
    tx = sum(link["tx_bps"] for link in links)
    header = (
        f"{start:%H:%M}–{end:%H:%M} UTC · router {len(devices)} ခု"
        f" · upstream link {len(links)} ခု"
    )
    total = f"Total now (လက်ရှိ စုစုပေါင်း): down {_fmt_bps(rx)} · up {_fmt_bps(tx)}"
    lines = [header, total, ""]
    sites: dict[str, list[dict]] = {}
    for device in devices:
        sites.setdefault(device["site_name"] or "Other", []).append(device)
    for site_name, members in sites.items():
        lines.append(site_name)
        for device in members:
            lines.extend(_device_lines(device, report["window_minutes"]))
        lines.append("")
    lines.append("NetPilot AI")
    return "\n".join(lines).rstrip()


def _chunks(text: str, limit: int = TELEGRAM_CHUNK) -> list[str]:
    chunks: list[str] = []
    current: list[str] = []
    size = 0
    for line in text.splitlines():
        if current and size + len(line) + 1 > limit:
            chunks.append("\n".join(current))
            current = []
            size = 0
        current.append(line)
        size += len(line) + 1
    if current:
        chunks.append("\n".join(current))
    return chunks


def send_telegram_reports(db: Session, window_minutes: int, now: datetime | None = None) -> dict:
    cfg = reveal_notifications(db)
    if not (cfg.get("enabled") and cfg.get("telegram_enabled")):
        return {"sent": 0, "reason": "telegram disabled"}
    report = build_report(db, window_minutes, now=now)
    groups: dict[str, list[dict]] = {}
    for device in report["devices"]:
        row = db.get(Device, device["device_id"])
        chat = notifications._telegram_chat_for(cfg, row)
        if chat:
            groups.setdefault(chat, []).append(device)
    if not groups:
        return {"sent": 0, "reason": "no telegram chat"}

    subject = f"NetPilot upstream bandwidth · last {window_minutes} min (နောက်ဆုံး {window_minutes} မိနစ်)"
    sent = 0
    for chat, devices in groups.items():
        for index, chunk in enumerate(_chunks(compose_message(report, devices))):
            chunk_subject = subject if index == 0 else f"{subject} (cont.)"
            try:
                notifications._send_telegram(cfg, chunk_subject, chunk, chat_id=chat)
            except notifications.NotificationError as exc:
                print(f"[bandwidth-report] telegram {chat} failed: {exc}")
                return {"sent": sent, "reason": str(exc), "chats": len(groups)}
            sent += 1
    return {"sent": sent, "chats": len(groups), "routers": len(report["devices"])}
