#!/usr/bin/env python3
"""Check whether the 15-minute rollup has enough history for a traffic forecast.

Reads only ``interface_traffic_15m`` (built by the scheduler with the
capacity-aware spike filter) and reports per-link forecast error for
15-minute, 1-hour and 4-hour horizons plus a time-of-day profile.

Run inside the container:
    docker exec netpilot python /app/scripts/forecast_check.py
or against a copy:
    python3 scripts/forecast_check.py --db /tmp/netpilot-copy.db
"""

from __future__ import annotations

import argparse
import sqlite3
import statistics
from datetime import datetime, timedelta, timezone

SLOT_MINUTES = 15
MAX_GAP_MINUTES = 30
MIN_SPAN_DAYS = 14.0
MIN_CONTINUOUS_DAYS = 12.0
MIN_COVERAGE = 0.90
MAX_MAE_1H = 8.0


def _utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _slot_of(ts: datetime) -> int:
    return ts.hour * 4 + ts.minute // SLOT_MINUTES


def _mae(pairs: list[tuple[float, float]]) -> float:
    return statistics.fmean(abs(actual - predicted) for actual, predicted in pairs) if pairs else float("nan")


def _links(con: sqlite3.Connection) -> list[dict]:
    rows = con.execute(
        """
        select c.device_id, c.interface, d.name, c.purchased_mbps,
               coalesce(i.speed_bps, 0)
        from upstream_link_configs c
        join devices d on d.id = c.device_id
        left join interfaces i on i.device_id = c.device_id and i.name = c.interface
        where c.monitored = 1
        order by d.name, c.interface
        """
    ).fetchall()
    links = []
    for device_id, interface, device, purchased_mbps, speed_bps in rows:
        capacity = float(purchased_mbps or 0) * 1_000_000 or float(speed_bps or 0)
        links.append(
            {
                "device_id": int(device_id),
                "interface": interface,
                "device": device,
                "capacity": capacity,
            }
        )
    return links


def _series(con: sqlite3.Connection, link: dict, cutoff: datetime) -> list[dict]:
    rows = con.execute(
        """
        select slot_ts, rx_med, tx_med, samples, rejected
        from interface_traffic_15m
        where device_id = ? and interface_name = ? and slot_ts >= ?
        order by slot_ts
        """,
        (link["device_id"], link["interface"], cutoff.isoformat(sep=" ")),
    ).fetchall()
    points = []
    for slot_ts, rx_med, tx_med, samples, rejected in rows:
        ts = datetime.fromisoformat(slot_ts)
        util = max(float(rx_med or 0), float(tx_med or 0)) / link["capacity"] * 100
        points.append(
            {
                "ts": ts,
                "util": util,
                "samples": int(samples or 0),
                "rejected": int(rejected or 0),
            }
        )
    return points


def _segments(points: list[dict]) -> list[list[dict]]:
    if not points:
        return []
    segments: list[list[dict]] = [[points[0]]]
    for point in points[1:]:
        if (point["ts"] - segments[-1][-1]["ts"]).total_seconds() > MAX_GAP_MINUTES * 60:
            segments.append([point])
        else:
            segments[-1].append(point)
    return segments


def _evaluate(points: list[dict]) -> dict:
    segments = _segments(points)
    errors: dict[str, list[tuple[float, float]]] = {
        "p15": [],
        "h1": [],
        "m1": [],
        "h4": [],
        "m4": [],
        "slot": [],
    }
    prior_by_slot: dict[int, list[float]] = {}
    for segment in segments:
        values = [point["util"] for point in segment]
        for index in range(1, len(segment)):
            actual = values[index]
            candidates = {
                "p15": values[index - 1],
                "h1": values[index - 4] if index >= 4 else None,
                "m1": statistics.fmean(values[index - 4:index]) if index >= 4 else None,
                "h4": values[index - 16] if index >= 16 else None,
                "m4": statistics.fmean(values[index - 16:index]) if index >= 16 else None,
            }
            seen = prior_by_slot.get(_slot_of(segment[index]["ts"]))
            candidates["slot"] = statistics.median(seen) if seen else None
            for name, predicted in candidates.items():
                if predicted is not None:
                    errors[name].append((actual, predicted))
        for point in segment:
            prior_by_slot.setdefault(_slot_of(point["ts"]), []).append(point["util"])
    return {"segments": segments, "errors": errors}


def _status(span_days: float, continuous_days: float, coverage: float, mae_1h: float, mae_slot: float) -> list[str]:
    reasons = []
    if span_days < MIN_SPAN_DAYS:
        reasons.append(f"span {span_days:.1f}d < {MIN_SPAN_DAYS:.0f}d")
    if continuous_days < MIN_CONTINUOUS_DAYS:
        reasons.append(f"continuous {continuous_days:.1f}d < {MIN_CONTINUOUS_DAYS:.0f}d")
    if coverage < MIN_COVERAGE:
        reasons.append(f"coverage {coverage * 100:.0f}% < {MIN_COVERAGE * 100:.0f}%")
    if mae_1h == mae_1h and mae_1h > MAX_MAE_1H:
        reasons.append(f"1h MAE {mae_1h:.1f}pp > {MAX_MAE_1H:.0f}pp")
    if not (mae_slot == mae_slot) or not (mae_slot < mae_1h):
        reasons.append("daily profile does not beat 1h persistence")
    return reasons


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", default="/data/netpilot.db", help="SQLite database path")
    parser.add_argument("--days", type=int, default=14, help="history window in days")
    args = parser.parse_args()

    con = sqlite3.connect(f"file:{args.db}?mode=ro", uri=True)
    cutoff = _utcnow() - timedelta(days=args.days)
    links = _links(con)
    print(f"NetPilot forecast readiness — {_utcnow():%Y-%m-%d %H:%M} UTC")
    print(f"DB {args.db} · window {args.days}d · rollup interface_traffic_15m")
    print(
        "\nlink                              span_d cont_d segs  bkt cover rej%   MAE15  MAE1h MAEm1h  MAE4h  MAEsmed"
    )
    failures = 0
    for link in links:
        if not link["capacity"]:
            print(f"{link['device'] + ' / ' + link['interface']:33} no capacity configured; skipped")
            continue
        points = _series(con, link, cutoff)
        if len(points) < 2:
            print(f"{link['device'] + ' / ' + link['interface']:33} no rollup data")
            failures += 1
            continue
        span_days = (points[-1]["ts"] - points[0]["ts"]).total_seconds() / 86400
        result = _evaluate(points)
        segments = result["segments"]
        continuous_hours = sum(
            (seg[-1]["ts"] - seg[0]["ts"]).total_seconds() / 3600 for seg in segments
        )
        expected = max(span_days * 24 * 60 / SLOT_MINUTES, 1)
        coverage = len(points) / expected
        samples = sum(point["samples"] for point in points)
        rejected = sum(point["rejected"] for point in points)
        reject_pct = rejected / (samples + rejected) * 100 if samples + rejected else 0
        errors = result["errors"]
        mae = {name: _mae(pairs) for name, pairs in errors.items()}
        reasons = _status(
            span_days, continuous_hours / 24, coverage, mae["h1"], mae["slot"]
        )
        if reasons:
            failures += 1
        label = f"{link['device']} / {link['interface']}"
        print(
            f"{label:33} {span_days:6.1f} {continuous_hours / 24:6.1f} {len(segments):4}"
            f" {len(points):4} {coverage * 100:4.0f}% {reject_pct:4.1f}"
            f" {mae['p15']:7.1f} {mae['h1']:6.1f} {mae['m1']:6.1f} {mae['h4']:6.1f} {mae['slot']:8.1f}"
            f"  {'READY' if not reasons else 'NOT READY'}"
        )
        if reasons:
            print(f"{'':33}   -> {'; '.join(reasons)}")

    print(
        "\nMAE = mean absolute error in percentage points of purchased capacity."
        "\nMAE15 last value · MAE1h value 1h ago · MAEm1h mean of previous hour"
        "\nMAE4h value 4h ago · MAEsmed same time-of-day median from earlier days"
        f"\nReadiness needs span >= {MIN_SPAN_DAYS:.0f}d, continuous >= {MIN_CONTINUOUS_DAYS:.0f}d,"
        f" coverage >= {MIN_COVERAGE * 100:.0f}%, 1h MAE <= {MAX_MAE_1H:.0f}pp,"
        " and the daily profile better than 1h persistence."
    )
    print(f"\nOverall: {'READY' if failures == 0 and links else 'NOT READY'} ({failures} of {len(links)} links need more data)")
    con.close()


if __name__ == "__main__":
    main()
