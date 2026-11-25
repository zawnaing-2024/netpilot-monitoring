from difflib import get_close_matches

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user, require_admin, require_devices_manage
from ..models import Alert, Device, Interface, Site, TopologyLink, utcnow
from ..schemas import SiteCreate, SiteUpdate, TopologyLinkCreate
from ..serializers import site_dict
from ..services import topology

router = APIRouter(prefix="/api/sites", tags=["sites"], dependencies=[Depends(get_current_user)])


def _site_stats(db: Session) -> dict[int, dict]:
    total = dict(db.query(Device.site_id, func.count(Device.id)).group_by(Device.site_id).all())
    online = dict(
        db.query(Device.site_id, func.count(Device.id))
        .filter(Device.status == "online")
        .group_by(Device.site_id)
        .all()
    )
    alerts = dict(
        db.query(Alert.site_id, func.count(Alert.id))
        .filter(Alert.status.in_(["open", "acknowledged"]))
        .group_by(Alert.site_id)
        .all()
    )
    stats: dict[int, dict] = {}
    for site_id in set(total) | set(online) | set(alerts):
        if site_id is None:
            continue
        stats[site_id] = {
            "device_count": total.get(site_id, 0),
            "online_count": online.get(site_id, 0),
            "offline_count": total.get(site_id, 0) - online.get(site_id, 0),
            "open_alerts": alerts.get(site_id, 0),
        }
    return stats


@router.get("")
def list_sites(db: Session = Depends(get_db)):
    stats = _site_stats(db)
    sites = db.query(Site).order_by(Site.name).all()
    result = []
    for site in sites:
        data = site_dict(site)
        data.update(
            stats.get(
                site.id,
                {"device_count": 0, "online_count": 0, "offline_count": 0, "open_alerts": 0},
            )
        )
        result.append(data)
    return result


@router.post("", status_code=201, dependencies=[Depends(require_admin)])
def create_site(payload: SiteCreate, db: Session = Depends(get_db)):
    if db.query(Site).filter(func.lower(Site.name) == payload.name.strip().lower()).first():
        raise HTTPException(status_code=409, detail="A site with that name already exists")
    site = Site(
        name=payload.name.strip(),
        code=payload.code.strip(),
        location=payload.location.strip(),
        description=payload.description.strip(),
    )
    db.add(site)
    db.commit()
    db.refresh(site)
    data = site_dict(site)
    data.update({"device_count": 0, "online_count": 0, "offline_count": 0, "open_alerts": 0})
    return data


@router.put("/{site_id}", dependencies=[Depends(require_admin)])
def update_site(site_id: int, payload: SiteUpdate, db: Session = Depends(get_db)):
    site = db.get(Site, site_id)
    if site is None:
        raise HTTPException(status_code=404, detail="Site not found")
    if payload.name is not None:
        name = payload.name.strip()
        duplicate = (
            db.query(Site)
            .filter(func.lower(Site.name) == name.lower(), Site.id != site_id)
            .first()
        )
        if duplicate:
            raise HTTPException(status_code=409, detail="A site with that name already exists")
        site.name = name
    if payload.code is not None:
        site.code = payload.code.strip()
    if payload.location is not None:
        site.location = payload.location.strip()
    if payload.description is not None:
        site.description = payload.description.strip()
    db.commit()
    db.refresh(site)
    data = site_dict(site)
    data.update(_site_stats(db).get(site.id, {"device_count": 0, "online_count": 0, "offline_count": 0, "open_alerts": 0}))
    return data


@router.get("/{site_id}/topology")
def get_site_topology(site_id: int, db: Session = Depends(get_db)):
    site = db.get(Site, site_id)
    if site is None:
        raise HTTPException(status_code=404, detail="Site not found")
    return topology.site_topology(db, site)


@router.post("/{site_id}/topology/discover", dependencies=[Depends(require_devices_manage)])
def discover_site_topology(site_id: int, db: Session = Depends(get_db)):
    site = db.get(Site, site_id)
    if site is None:
        raise HTTPException(status_code=404, detail="Site not found")
    discovery = topology.discover_site(db, site)
    return {**topology.site_topology(db, site), "discovery": discovery}


def _check_interface(db: Session, device: Device, name: str) -> None:
    names = [row[0] for row in db.query(Interface.name).filter(Interface.device_id == device.id).all()]
    if not names or name in names:
        return

    def rank(candidate: str) -> tuple:
        rest = candidate[len(name) :]
        return (1 if rest[:1].isdigit() else 0, len(candidate), candidate)

    prefix = [candidate for candidate in names if candidate.startswith(name)]
    guess = min(prefix, key=rank) if prefix else (get_close_matches(name, names, n=1, cutoff=0.5) or [None])[0]
    hint = f" Did you mean '{guess}'?" if guess else ""
    raise HTTPException(status_code=400, detail=f"{device.name} has no interface '{name}'.{hint}")


@router.post(
    "/{site_id}/topology/links",
    status_code=201,
    dependencies=[Depends(require_devices_manage)],
)
def add_site_topology_link(site_id: int, payload: TopologyLinkCreate, db: Session = Depends(get_db)):
    site = db.get(Site, site_id)
    if site is None:
        raise HTTPException(status_code=404, detail="Site not found")
    local = db.get(Device, payload.device_id)
    peer = db.get(Device, payload.peer_device_id)
    if local is None or local.site_id != site_id:
        raise HTTPException(status_code=400, detail="The local router must belong to this site")
    if peer is None or peer.site_id != site_id:
        raise HTTPException(status_code=400, detail="The peer router must belong to this site")
    if local.id == peer.id:
        raise HTTPException(status_code=400, detail="A router cannot link to itself")
    _check_interface(db, local, payload.interface)
    _check_interface(db, peer, payload.peer_interface)
    reverse = (
        db.query(TopologyLink)
        .filter(
            TopologyLink.site_id == site_id,
            TopologyLink.source == "manual",
            TopologyLink.device_id == peer.id,
            TopologyLink.peer_device_id == local.id,
        )
        .first()
    )
    if reverse is not None:
        raise HTTPException(status_code=409, detail="This link is already defined in the other direction")
    link = (
        db.query(TopologyLink)
        .filter(
            TopologyLink.site_id == site_id,
            TopologyLink.source == "manual",
            TopologyLink.device_id == local.id,
            TopologyLink.interface == payload.interface,
        )
        .first()
    )
    if link is None:
        link = TopologyLink(
            site_id=site_id,
            device_id=local.id,
            interface=payload.interface,
            peer_key="manual",
            source="manual",
        )
        db.add(link)
    link.peer_device_id = peer.id
    link.peer_interface = payload.peer_interface
    link.peer_name = peer.name
    link.peer_address = peer.host
    link.peer_mac = ""
    link.peer_platform = peer.model or peer.board_name
    link.last_seen_at = utcnow()
    db.commit()
    return topology.site_topology(db, site)


@router.delete(
    "/{site_id}/topology/links/{link_id}",
    dependencies=[Depends(require_devices_manage)],
)
def remove_site_topology_link(site_id: int, link_id: int, db: Session = Depends(get_db)):
    link = db.get(TopologyLink, link_id)
    if link is None or link.site_id != site_id:
        raise HTTPException(status_code=404, detail="Topology link not found")
    if link.source != "manual":
        raise HTTPException(
            status_code=400,
            detail="Discovered links refresh automatically; remove this link at the router instead",
        )
    db.delete(link)
    db.commit()
    return {"ok": True}


@router.delete("/{site_id}", dependencies=[Depends(require_admin)])
def delete_site(site_id: int, db: Session = Depends(get_db)):
    site = db.get(Site, site_id)
    if site is None:
        raise HTTPException(status_code=404, detail="Site not found")
    db.delete(site)
    db.commit()
    return {"ok": True}
