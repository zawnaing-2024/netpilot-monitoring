from bisect import bisect_right
from datetime import timedelta

from ..models import DeviceMetric


def other_device_sampled(start, end, device_id: int, timestamps: dict[int, list]) -> bool:
    others = [series for other_id, series in timestamps.items() if other_id != device_id and len(series) > 1]
    if not others:
        # With a single reporting device a quiet span cannot be told apart from a collector outage.
        return True
    margin = timedelta(seconds=90)
    low, high = start + margin, end - margin
    if high <= low:
        return True
    for series in others:
        index = bisect_right(series, low)
        if index < len(series) and series[index] < high:
            return True
    return False


def device_availability(
    rows: list[DeviceMetric],
    interval: int,
    span_start,
    now,
    timestamps: dict[int, list],
    device_id: int,
) -> dict:
    if not rows:
        return {
            "availability_pct": None,
            "samples": 0,
            "gaps": 0,
            "collector_gaps": 0,
            "reboots": 0,
            "max_gap_seconds": None,
            "monitored_seconds": 0,
        }
    gap_threshold = max(interval * 3, 240)
    span_seconds = max((now - span_start).total_seconds(), 1)
    downtime = 0.0
    collector_seconds = 0.0
    gaps = 0
    collector_gaps = 0
    max_gap = 0.0
    reboots = 0

    def account(start, end) -> None:
        nonlocal downtime, collector_seconds, gaps, collector_gaps, max_gap
        seconds = (end - start).total_seconds()
        if seconds <= gap_threshold:
            return
        if other_device_sampled(start, end, device_id, timestamps):
            gaps += 1
            max_gap = max(max_gap, seconds)
            downtime += seconds - interval
        else:
            collector_gaps += 1
            collector_seconds += seconds

    account(span_start, rows[0].ts)
    previous = rows[0]
    for row in rows[1:]:
        account(previous.ts, row.ts)
        if (
            row.uptime_seconds is not None
            and previous.uptime_seconds is not None
            and row.uptime_seconds + 60 < previous.uptime_seconds
        ):
            reboots += 1
        previous = row
    account(rows[-1].ts, now)

    measured = max(span_seconds - collector_seconds, 1.0)
    availability = 100.0 * (1 - min(downtime, measured) / measured)
    return {
        "availability_pct": round(max(0.0, min(availability, 100.0)), 2),
        "samples": len(rows),
        "gaps": gaps,
        "collector_gaps": collector_gaps,
        "reboots": reboots,
        "max_gap_seconds": round(max_gap, 1) if max_gap else None,
        "monitored_seconds": round(measured),
    }
