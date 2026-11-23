import hashlib
import threading
import time
from datetime import datetime, timezone

import httpx
from sqlalchemy.orm import Session

from ..models import ConfigBackup, Device, utcnow
from .collector import credentials_from_device
from .mikrotik.base import MikrotikError
from .mikrotik.rest import RouterOsRestConnector

BACKUP_CHUNK_SIZE = 32768
BACKUP_MAX_BYTES = 8 * 1024 * 1024
BACKUP_FILE_WAIT_SECONDS = 20.0
BACKUP_TIMEOUT = httpx.Timeout(60.0, connect=10.0)

_locks: dict[int, threading.Lock] = {}
_locks_guard = threading.Lock()


def _device_lock(device_id: int) -> threading.Lock:
    with _locks_guard:
        lock = _locks.get(device_id)
        if lock is None:
            lock = threading.Lock()
            _locks[device_id] = lock
        return lock


def backup_due(device: Device, now: datetime | None = None) -> bool:
    if not device.backup_enabled:
        return False
    interval_hours = max(int(device.backup_interval_hours or 24), 1)
    if device.last_backup_at is None:
        return True
    reference = now or utcnow()
    return (reference - device.last_backup_at).total_seconds() >= interval_hours * 3600


def _rest_connector(device: Device) -> RouterOsRestConnector:
    if (device.protocol or "rest") != "rest":
        raise MikrotikError(
            "Configuration backup needs the REST protocol; this device uses the binary API."
        )
    return RouterOsRestConnector(credentials_from_device(device))


def _wait_for_file(client: httpx.Client, connector: RouterOsRestConnector, filename: str) -> int:
    deadline = time.monotonic() + BACKUP_FILE_WAIT_SECONDS
    while True:
        rows = connector._request(client, "GET", "/rest/file") or []
        for row in rows:
            if isinstance(row, dict) and row.get("name") == filename:
                return int(str(row.get("size") or 0))
        if time.monotonic() >= deadline:
            raise MikrotikError(f"RouterOS did not create {filename} within {int(BACKUP_FILE_WAIT_SECONDS)}s")
        time.sleep(0.5)


def _read_file(client: httpx.Client, connector: RouterOsRestConnector, filename: str) -> str:
    chunks: list[str] = []
    total = 0
    offset = 0
    while True:
        try:
            rows = connector._request(
                client,
                "POST",
                "/rest/file/read",
                {"file": filename, "chunk-size": str(BACKUP_CHUNK_SIZE), "offset": str(offset)},
            )
        except MikrotikError as exc:
            if "out of file bounds" in exc.message.lower():
                break
            if "no such command" in exc.message.lower():
                raise MikrotikError(
                    "This RouterOS version cannot read files over REST. Upgrade to RouterOS 7.13 or newer.",
                    auth_failed=exc.auth_failed,
                ) from exc
            raise
        data = ""
        if isinstance(rows, list) and rows and isinstance(rows[0], dict):
            data = str(rows[0].get("data") or "")
        elif isinstance(rows, dict):
            data = str(rows.get("data") or "")
        if not data:
            break
        chunks.append(data)
        total += len(data.encode("utf-8"))
        offset += len(data.encode("utf-8"))
        if total > BACKUP_MAX_BYTES:
            raise MikrotikError("Export file is larger than the 8 MB backup limit")
    return "".join(chunks)


def _remove_router_file(client: httpx.Client, connector: RouterOsRestConnector, filename: str) -> None:
    try:
        connector._request(client, "DELETE", f"/rest/file/{filename}")
    except MikrotikError:
        try:
            rows = connector._request(client, "GET", "/rest/file") or []
            for row in rows:
                if isinstance(row, dict) and row.get("name") == filename and row.get(".id"):
                    connector._request(client, "POST", "/rest/file/remove", {".id": row[".id"]})
                    return
        except MikrotikError:
            pass


def run_backup(db: Session, device: Device, trigger: str = "manual") -> ConfigBackup:
    """Export the router configuration and store it in NetPilot.

    The export intentionally omits passwords and keys (RouterOS default without
    show-sensitive); the temporary .rsc file is removed from the router afterwards.
    """
    lock = _device_lock(device.id)
    if not lock.acquire(blocking=False):
        raise MikrotikError("A configuration backup is already running for this device")
    try:
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
        filename = f"netpilot-{device.id}-{stamp}.rsc"
        step = "exporting the configuration"
        try:
            connector = _rest_connector(device)
            connector.export_config(filename, BACKUP_TIMEOUT)
            with connector._client(BACKUP_TIMEOUT) as client:
                try:
                    step = "waiting for the export file"
                    _wait_for_file(client, connector, filename)
                    step = "reading the export file"
                    config = _read_file(client, connector, filename)
                finally:
                    _remove_router_file(client, connector, filename)
        except MikrotikError as exc:
            _record_failure(db, device, f"{step}: {exc.message}")
            raise
        except Exception as exc:  # keep the scheduler alive on unexpected errors
            _record_failure(db, device, f"{step}: {exc}")
            raise MikrotikError(f"{step}: {exc}") from exc

        if not config.strip():
            message = "RouterOS returned an empty configuration export"
            _record_failure(db, device, message)
            raise MikrotikError(message)

        encoded = config.encode("utf-8")
        record = ConfigBackup(
            device_id=device.id,
            trigger=trigger,
            filename=filename,
            size_bytes=len(encoded),
            sha256=hashlib.sha256(encoded).hexdigest(),
            config=config,
        )
        db.add(record)
        device.last_backup_at = utcnow()
        device.last_backup_status = "ok"
        device.last_backup_error = ""
        db.commit()
        db.refresh(record)
        return record
    finally:
        lock.release()


def _record_failure(db: Session, device: Device, message: str) -> None:
    device.last_backup_at = utcnow()
    device.last_backup_status = "error"
    device.last_backup_error = message[:2000]
    db.commit()
