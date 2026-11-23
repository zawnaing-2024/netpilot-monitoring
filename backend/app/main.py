from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .config import BASE_DIR, settings
from .database import init_db
from .routers import (
    alerts,
    auth,
    automation,
    dashboard,
    devices,
    incidents,
    maintenance,
    noc,
    permissions,
    reports,
    settings as settings_router,
    sites,
    troubleshoot,
    users,
)
from .seed import seed
from .services.scheduler import start_scheduler, stop_scheduler

FRONTEND_DIST = BASE_DIR.parent / "frontend" / "dist"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    seed()
    start_scheduler()
    yield
    stop_scheduler()


app = FastAPI(title=settings.app_name, version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(permissions.router)
app.include_router(users.router)
app.include_router(sites.router)
app.include_router(devices.router)
app.include_router(dashboard.router)
app.include_router(noc.router)
app.include_router(alerts.router)
app.include_router(incidents.router)
app.include_router(maintenance.router)
app.include_router(reports.router)
app.include_router(troubleshoot.router)
app.include_router(automation.router)
app.include_router(settings_router.router)


@app.get("/api/health")
def health():
    return {"status": "ok", "app": settings.app_name, "version": "0.1.0"}


if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str):
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")
