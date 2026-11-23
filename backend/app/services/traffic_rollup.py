"""Hourly traffic rollups so monthly/yearly charts survive raw-metric pruning."""

from datetime import datetime, timedelta

from sqlalchemy import func

from ..database import SessionLocal
from ..models import InterfaceMetric, InterfaceTrafficHour, utcnow

BACKFILL_DAYS = 7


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
