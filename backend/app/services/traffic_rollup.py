"""Traffic rollups: hourly for long-range charts, 15-minute for forecasting."""

import math
import statistics
from collections import Counter
from datetime import datetime, timedelta

from sqlalchemy import func

from ..database import SessionLocal
from ..models import (
    Interface,
    InterfaceMetric,
    InterfaceTraffic15m,
    InterfaceTrafficHour,
    UpstreamLinkConfig,
    utcnow,
)

BACKFILL_DAYS = 7
BACKFILL_15M_HOURS = 48
ROLLUP_15M_MINUTES = 90
SLOT_MINUTES = 15
FILTER_RATIO = 20.0
FILTER_MIN_MEDIAN = 2_000_000.0


def backfill_interface_hourly(days: int = BACKFILL_DAYS) -> int:
    """Fold raw traffic samples into per-hour rows without duplicating existing buckets."""
    db = SessionLocal()
    try:
        cutoff = utcnow() - timedelta(days=days)
        if db.bind is not None and db.bind.dialect.name == "sqlite":
            groups = _groups_sqlite(db, cutoff)
        else:
            groups = _groups_python(db, cutoff)
        existing = {
            (row.device_id, row.interface_name, row.hour_ts)
            for row in db.query(
                InterfaceTrafficHour.device_id,
                InterfaceTrafficHour.interface_name,
                InterfaceTrafficHour.hour_ts,
            )
            .filter(InterfaceTrafficHour.hour_ts >= cutoff)
            .all()
        }
        inserted = 0
        for key, stats in groups.items():
            if key in existing:
                continue
            db.add(InterfaceTrafficHour(device_id=key[0], interface_name=key[1], hour_ts=key[2], **stats))
            inserted += 1
        db.commit()
        if inserted:
            print(f"[traffic] backfilled {inserted} hourly rollup rows")
        return inserted
    except Exception as exc:  # pragma: no cover - startup helper must never crash the app
        db.rollback()
        print(f"[traffic] hourly backfill failed: {exc}")
        return 0
    finally:
        db.close()


def _groups_sqlite(db, cutoff) -> dict:
    hour = func.strftime("%Y-%m-%d %H:00:00", InterfaceMetric.ts)
    rows = (
        db.query(
            InterfaceMetric.device_id,
            InterfaceMetric.interface_name,
            hour.label("hour"),
            func.sum(InterfaceMetric.rx_bps),
            func.sum(InterfaceMetric.tx_bps),
            func.min(InterfaceMetric.rx_bps),
            func.max(InterfaceMetric.rx_bps),
            func.min(InterfaceMetric.tx_bps),
            func.max(InterfaceMetric.tx_bps),
            func.count(InterfaceMetric.id),
        )
        .filter(InterfaceMetric.ts >= cutoff)
        .group_by(InterfaceMetric.device_id, InterfaceMetric.interface_name, hour)
        .all()
    )
    groups = {}
    for row in rows:
        try:
            hour_ts = datetime.strptime(str(row.hour), "%Y-%m-%d %H:%M:%S")
        except ValueError:
            continue
        groups[(row[0], row[1], hour_ts)] = {
            "rx_sum": round(row[3] or 0, 1),
            "tx_sum": round(row[4] or 0, 1),
            "rx_min": round(row[5] or 0, 1),
            "rx_max": round(row[6] or 0, 1),
            "tx_min": round(row[7] or 0, 1),
            "tx_max": round(row[8] or 0, 1),
            "samples": int(row[9] or 0),
        }
    return groups


def _groups_python(db, cutoff) -> dict:
    rows = (
        db.query(
            InterfaceMetric.device_id,
            InterfaceMetric.interface_name,
            InterfaceMetric.ts,
            InterfaceMetric.rx_bps,
            InterfaceMetric.tx_bps,
        )
        .filter(InterfaceMetric.ts >= cutoff)
        .order_by(InterfaceMetric.ts)
        .all()
    )
    groups: dict = {}
    for device_id, name, ts, rx, tx in rows:
        key = (device_id, name, ts.replace(minute=0, second=0, microsecond=0))
        stats = groups.get(key)
        if stats is None:
            groups[key] = {
                "rx_sum": rx,
                "tx_sum": tx,
                "rx_min": rx,
                "rx_max": rx,
                "tx_min": tx,
                "tx_max": tx,
                "samples": 1,
            }
            continue
        stats["rx_sum"] += rx
        stats["tx_sum"] += tx
        stats["rx_min"] = min(stats["rx_min"], rx)
        stats["rx_max"] = max(stats["rx_max"], rx)
        stats["tx_min"] = min(stats["tx_min"], tx)
        stats["tx_max"] = max(stats["tx_max"], tx)
        stats["samples"] += 1
    return groups


def backfill_interface_15m(hours: int = BACKFILL_15M_HOURS) -> int:
    """Refresh recent 15-minute buckets with spike-filtered traffic statistics."""
    written = _rollup_15m(hours)
    if written:
        print(f"[traffic] wrote {written} 15-minute rollup rows ({hours}h window)")
    return written


def rollup_interface_15m(minutes: int = ROLLUP_15M_MINUTES) -> int:
    """Recompute the trailing window so late samples and partial slots are corrected."""
    return _rollup_15m(minutes / 60)


def _rollup_15m(hours: float) -> int:
    db = SessionLocal()
    try:
        cutoff = utcnow() - timedelta(hours=hours)
        caps = _capacity_caps(db)
        groups = _collect_15m(db, cutoff, caps)
        return _upsert_15m(db, groups)
    except Exception as exc:  # pragma: no cover - background helper must never crash
        db.rollback()
        print(f"[traffic] 15-minute rollup failed: {exc}")
        return 0
    finally:
        db.close()


def _capacity_caps(db) -> dict[tuple[int, str], float]:
    """Hard ceilings: physical speed, or twice the purchased rate when speed is unknown."""
    caps: dict[tuple[int, str], float] = {}
    for device_id, name, speed in db.query(
        Interface.device_id, Interface.name, Interface.speed_bps
    ).all():
        if speed:
            caps[(device_id, name)] = float(speed)
    for device_id, name, mbps in (
        db.query(
            UpstreamLinkConfig.device_id,
            UpstreamLinkConfig.interface,
            UpstreamLinkConfig.purchased_mbps,
        )
        .filter(UpstreamLinkConfig.monitored.is_(True))
        .all()
    ):
        key = (device_id, name)
        caps[key] = max(caps.get(key, 0.0), float(mbps or 0) * 2_000_000)
    return caps


def _collect_15m(db, cutoff: datetime, caps: dict) -> dict:
    rows = (
        db.query(
            InterfaceMetric.device_id,
            InterfaceMetric.interface_name,
            InterfaceMetric.ts,
            InterfaceMetric.rx_bps,
            InterfaceMetric.tx_bps,
        )
        .filter(InterfaceMetric.ts >= cutoff)
        .order_by(InterfaceMetric.device_id, InterfaceMetric.interface_name, InterfaceMetric.ts)
        .execution_options(yield_per=2000)
    )
    groups: dict = {}
    current: tuple[int, str] | None = None
    samples: list[tuple[datetime, float, float]] = []

    def flush() -> None:
        if current is None:
            return
        for slot, stats in _filtered_buckets(samples, caps.get(current)).items():
            groups[(current[0], current[1], slot)] = stats

    for device_id, name, ts, rx, tx in rows:
        key = (device_id, name)
        if key != current:
            flush()
            current = key
            samples = []
        samples.append((ts, float(rx or 0), float(tx or 0)))
    flush()
    return groups


def _slot(ts: datetime) -> datetime:
    return ts.replace(minute=ts.minute - ts.minute % SLOT_MINUTES, second=0, microsecond=0)


def _neighbor_median(values: list[float], index: int) -> float:
    window = values[max(0, index - 2):index] + values[index + 1:index + 3]
    return statistics.median(window) if window else values[index]


def _is_spike(value: float, neighbor_median: float, cap: float | None) -> bool:
    if value is None or not math.isfinite(value) or value < 0:
        return True
    if cap and value > cap:
        return True
    if neighbor_median >= FILTER_MIN_MEDIAN and value > neighbor_median * FILTER_RATIO:
        return True
    return False


def _filtered_buckets(
    samples: list[tuple[datetime, float, float]], cap: float | None
) -> dict[datetime, dict]:
    if not samples:
        return {}
    rxs = [item[1] for item in samples]
    txs = [item[2] for item in samples]
    accepted: list[tuple[datetime, float, float]] = []
    rejected: Counter = Counter()
    for index, (ts, rx, tx) in enumerate(samples):
        if _is_spike(rx, _neighbor_median(rxs, index), cap) or _is_spike(
            tx, _neighbor_median(txs, index), cap
        ):
            rejected[_slot(ts)] += 1
        else:
            accepted.append((ts, rx, tx))

    buckets: dict[datetime, dict] = {}
    for ts, rx, tx in accepted:
        bucket = buckets.setdefault(_slot(ts), {"rx": [], "tx": [], "rejected": 0})
        bucket["rx"].append(rx)
        bucket["tx"].append(tx)
    for slot, count in rejected.items():
        if slot in buckets:
            buckets[slot]["rejected"] = count

    stats: dict[datetime, dict] = {}
    for slot, bucket in buckets.items():
        rx_values, tx_values = bucket["rx"], bucket["tx"]
        stats[slot] = {
            "rx_avg": round(statistics.fmean(rx_values), 1),
            "tx_avg": round(statistics.fmean(tx_values), 1),
            "rx_med": round(statistics.median(rx_values), 1),
            "tx_med": round(statistics.median(tx_values), 1),
            "rx_max": round(max(rx_values), 1),
            "tx_max": round(max(tx_values), 1),
            "samples": len(rx_values),
            "rejected": bucket["rejected"],
        }
    return stats


def _upsert_15m(db, groups: dict) -> int:
    if not groups:
        return 0
    start = min(key[2] for key in groups)
    end = max(key[2] for key in groups)
    existing = {
        (row.device_id, row.interface_name, row.slot_ts): row
        for row in db.query(InterfaceTraffic15m)
        .filter(InterfaceTraffic15m.slot_ts >= start, InterfaceTraffic15m.slot_ts <= end)
        .all()
    }
    for key, stats in groups.items():
        row = existing.get(key)
        if row is None:
            db.add(
                InterfaceTraffic15m(
                    device_id=key[0], interface_name=key[1], slot_ts=key[2], **stats
                )
            )
        else:
            for field, value in stats.items():
                setattr(row, field, value)
    db.commit()
    return len(groups)
