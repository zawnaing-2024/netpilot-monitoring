import threading
import time
from dataclasses import dataclass
from datetime import datetime

ROUTE_CACHE_TTL_SECONDS = 120.0


@dataclass(frozen=True)
class CachedRouteTable:
    routes: list[dict]
    total: int
    fetched_at: datetime
    expires_at: float


_cache: dict[int, CachedRouteTable] = {}
_locks: dict[int, threading.Lock] = {}
_guard = threading.Lock()


def get(device_id: int) -> CachedRouteTable | None:
    with _guard:
        entry = _cache.get(device_id)
    if entry is None or entry.expires_at <= time.monotonic():
        return None
    return entry


def put(device_id: int, routes: list[dict], total: int, fetched_at: datetime) -> CachedRouteTable:
    entry = CachedRouteTable(
        routes=routes,
        total=total,
        fetched_at=fetched_at,
        expires_at=time.monotonic() + ROUTE_CACHE_TTL_SECONDS,
    )
    with _guard:
        _cache[device_id] = entry
    return entry


def lock_for(device_id: int) -> threading.Lock:
    with _guard:
        lock = _locks.get(device_id)
        if lock is None:
            lock = threading.Lock()
            _locks[device_id] = lock
        return lock


def invalidate(device_id: int) -> None:
    with _guard:
        _cache.pop(device_id, None)
