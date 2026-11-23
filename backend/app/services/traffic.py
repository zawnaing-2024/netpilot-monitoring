from datetime import datetime, timedelta, timezone

from sqlalchemy import case, func, or_

from ..models import Interface

TRAFFIC_RAW_DAYS = 6
TRAFFIC_MAX_DAYS = 400

TRAFFIC_CATEGORIES = ("fiber", "rj45", "pppoe", "vlan", "bond", "other")
TRAFFIC_CATEGORY_LABELS = {
    "fiber": "Fiber",
    "rj45": "RJ45",
    "pppoe": "PPPoE",
    "vlan": "VLAN",
    "bond": "Bonding",
    "other": "Other / VPN",
}


def as_utc_naive(value: datetime) -> datetime:
    if value.tzinfo is not None:
        return value.astimezone(timezone.utc).replace(tzinfo=None)
    return value


def traffic_bucket_seconds(window: timedelta) -> int:
    seconds = window.total_seconds()
    if seconds <= 1.5 * 3600:
        return 60
    if seconds <= 3 * 3600:
        return 120
    if seconds <= 26 * 3600:
        return 300
    if seconds <= 8 * 86400:
        return 1800
    if seconds <= 35 * 86400:
        return 3600
    if seconds <= 100 * 86400:
        return 21600
    return 86400


def traffic_rate(value) -> float | None:
    return round(value, 1) if value is not None else None


def traffic_totals(points: list[dict], side: str) -> dict:
    samples = sum(point["samples"] for point in points)
    if not samples:
        return {"avg": None, "min": None, "max": None}
    total = sum((point[f"{side}_avg"] or 0) * point["samples"] for point in points)
    minimums = [point[f"{side}_min"] for point in points if point[f"{side}_min"] is not None]
    maximums = [point[f"{side}_max"] for point in points if point[f"{side}_max"] is not None]
    return {
        "avg": round(total / samples, 1),
        "min": min(minimums) if minimums else None,
        "max": max(maximums) if maximums else None,
    }


def interface_category(name: str | None, iface_type: str | None, sfp_present: bool | None) -> str:
    iface_type = (iface_type or "").lower()
    name = (name or "").lower()
    if "sfp" in iface_type or name.startswith("sfp") or sfp_present:
        return "fiber"
    if "pppoe" in iface_type or name.startswith("pppoe"):
        return "pppoe"
    if iface_type == "ether" or name.startswith("ether"):
        return "rj45"
    if "vlan" in iface_type or name.startswith("vlan"):
        return "vlan"
    if "bond" in iface_type or name.startswith("bond"):
        return "bond"
    return "other"


def interface_category_sql():
    """Mirror interface_category() for SQL joins against the interfaces table."""
    name = func.lower(func.coalesce(Interface.name, ""))
    iface_type = func.lower(func.coalesce(Interface.iface_type, ""))
    return case(
        (
            or_(
                Interface.sfp_present.is_(True),
                iface_type.like("%sfp%"),
                name.like("sfp%"),
            ),
            "fiber",
        ),
        (
            or_(iface_type.like("%pppoe%"), name.like("pppoe%")),
            "pppoe",
        ),
        (
            or_(iface_type == "ether", name.like("ether%")),
            "rj45",
        ),
        (
            or_(iface_type.like("%vlan%"), name.like("vlan%")),
            "vlan",
        ),
        (
            or_(iface_type.like("%bond%"), name.like("bond%")),
            "bond",
        ),
        else_="other",
    )
