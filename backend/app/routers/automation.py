import json

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session, joinedload

from ..database import get_db
from ..deps import get_current_user, require_admin
from ..models import AutomationTemplate, ChangeProposal, Device, RouterAddress, SubnetPlan, TraceRun, User, utcnow
from ..schemas import (
    PingRequest,
    ProposalCreate,
    ScriptProposalCreate,
    SubnetPlanCreate,
    TemplateCreate,
    TemplateRender,
    TemplateUpdate,
    TemplateUse,
    TracerouteRequest,
)
from ..serializers import automation_template_dict, iso, proposal_dict, subnet_plan_dict
from ..services import automation as automation_service
from ..services import route_cache
from ..services.asn_lookup import enrich_traceroute
from ..services.collector import connector_for, credentials_from_device
from ..services.mikrotik.base import MikrotikError
from ..services.targets import resolve_target

router = APIRouter(prefix="/api/automation", tags=["automation"], dependencies=[Depends(get_current_user)])


def _get_proposal(db: Session, proposal_id: int) -> ChangeProposal:
    proposal = db.get(ChangeProposal, proposal_id)
    if proposal is None:
        raise HTTPException(status_code=404, detail="Proposal not found")
    return proposal


@router.get("/actions")
def actions():
    return automation_service.catalog()


def _get_template(db: Session, template_id: int) -> AutomationTemplate:
    template = db.get(AutomationTemplate, template_id)
    if template is None:
        raise HTTPException(status_code=404, detail="Template not found")
    return template


@router.get("/templates")
def list_templates(db: Session = Depends(get_db)):
    templates = db.query(AutomationTemplate).order_by(AutomationTemplate.name.asc()).all()
    return [automation_template_dict(template) for template in templates]


@router.post("/templates", status_code=201, dependencies=[Depends(require_admin)])
def create_template(
    payload: TemplateCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        body = automation_service.clean_script(payload.body)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    template = AutomationTemplate(
        name=payload.name.strip(),
        description=payload.description.strip(),
        body=body,
        created_by=current_user.username,
    )
    db.add(template)
    db.commit()
    db.refresh(template)
    return automation_template_dict(template)


@router.put("/templates/{template_id}", dependencies=[Depends(require_admin)])
def update_template(
    template_id: int,
    payload: TemplateUpdate,
    db: Session = Depends(get_db),
):
    template = _get_template(db, template_id)
    if payload.name is not None:
        template.name = payload.name.strip()
    if payload.description is not None:
        template.description = payload.description.strip()
    if payload.body is not None:
        try:
            template.body = automation_service.clean_script(payload.body)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    template.updated_at = utcnow()
    db.commit()
    db.refresh(template)
    return automation_template_dict(template)


@router.delete("/templates/{template_id}", dependencies=[Depends(require_admin)])
def delete_template(template_id: int, db: Session = Depends(get_db)):
    template = _get_template(db, template_id)
    db.delete(template)
    db.commit()
    return {"ok": True}


@router.post("/templates/{template_id}/render", dependencies=[Depends(require_admin)])
def render_template(template_id: int, payload: TemplateRender, db: Session = Depends(get_db)):
    template = _get_template(db, template_id)
    try:
        script = automation_service.render_template(template.body, payload.variables)
        commands = automation_service.script_lines(script)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"script": script, "commands": commands, "variables": automation_service.template_variables(template.body)}


@router.post("/templates/{template_id}/propose", status_code=201, dependencies=[Depends(require_admin)])
def propose_template(
    template_id: int,
    payload: TemplateUse,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    template = _get_template(db, template_id)
    device = db.get(Device, payload.device_id)
    if device is None:
        raise HTTPException(status_code=400, detail="Device not found")
    try:
        script = automation_service.render_template(template.body, payload.variables)
        proposal = automation_service.create_script_proposal(
            db, device, script, current_user.username, template=template
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return proposal_dict(proposal, device)


@router.post("/scripts", status_code=201, dependencies=[Depends(require_admin)])
def create_script_proposal(
    payload: ScriptProposalCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    device = db.get(Device, payload.device_id)
    if device is None:
        raise HTTPException(status_code=400, detail="Device not found")
    template = db.get(AutomationTemplate, payload.template_id) if payload.template_id else None
    try:
        proposal = automation_service.create_script_proposal(
            db, device, payload.source, current_user.username, template=template
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return proposal_dict(proposal, device)


@router.get("/proposals")
def list_proposals(
    status: str | None = Query(default=None),
    device_id: int | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
):
    query = db.query(ChangeProposal).options(joinedload(ChangeProposal.device))
    if status:
        query = query.filter(ChangeProposal.status.in_(status.split(",")))
    if device_id:
        query = query.filter(ChangeProposal.device_id == device_id)
    proposals = query.order_by(ChangeProposal.created_at.desc()).limit(limit).all()
    return [proposal_dict(proposal, proposal.device) for proposal in proposals]


@router.post("/proposals", status_code=201, dependencies=[Depends(require_admin)])
def create_proposal(
    payload: ProposalCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    device = db.get(Device, payload.device_id)
    if device is None:
        raise HTTPException(status_code=400, detail="Device not found")
    try:
        proposal = automation_service.create_proposal(
            db, device, payload.action_type, payload.params, current_user.username
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return proposal_dict(proposal, device)


@router.post("/proposals/{proposal_id}/approve", dependencies=[Depends(require_admin)])
def approve_proposal(
    proposal_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proposal = _get_proposal(db, proposal_id)
    try:
        automation_service.approve_proposal(db, proposal, current_user.username)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return proposal_dict(proposal, db.get(Device, proposal.device_id))


@router.post("/proposals/{proposal_id}/reject", dependencies=[Depends(require_admin)])
def reject_proposal(proposal_id: int, db: Session = Depends(get_db)):
    proposal = _get_proposal(db, proposal_id)
    try:
        automation_service.reject_proposal(db, proposal)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return proposal_dict(proposal, db.get(Device, proposal.device_id))


@router.post("/proposals/{proposal_id}/apply", dependencies=[Depends(require_admin)])
def apply_proposal(proposal_id: int, db: Session = Depends(get_db)):
    proposal = _get_proposal(db, proposal_id)
    try:
        automation_service.apply_proposal(db, proposal)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    route_cache.invalidate(proposal.device_id)
    return proposal_dict(proposal, db.get(Device, proposal.device_id))


@router.get("/subnet-plans")
def list_subnet_plans(db: Session = Depends(get_db)):
    plans = db.query(SubnetPlan).order_by(SubnetPlan.updated_at.desc(), SubnetPlan.id.desc()).all()
    device_ids = {plan.device_id for plan in plans}
    names = (
        {device.id: device.name for device in db.query(Device).filter(Device.id.in_(device_ids)).all()}
        if device_ids
        else {}
    )
    return [subnet_plan_dict(plan, names.get(plan.device_id)) for plan in plans]


@router.post("/subnet-plans", status_code=201, dependencies=[Depends(require_admin)])
def save_subnet_plan(
    payload: SubnetPlanCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    device = db.get(Device, payload.device_id)
    if device is None:
        raise HTTPException(status_code=400, detail="Device not found")
    addresses = (
        db.query(RouterAddress)
        .filter(RouterAddress.device_id == device.id)
        .order_by(RouterAddress.interface, RouterAddress.address)
        .all()
    )
    usage = None
    usage_error = ""
    if addresses:
        try:
            usage = connector_for(credentials_from_device(device)).ip_usage()
        except MikrotikError as exc:
            usage_error = exc.message
    leases = usage.leases if usage is not None else None
    arp = usage.arp if usage is not None else None
    if usage is not None and leases is None and arp is None:
        usage_error = "RouterOS did not return DHCP leases or ARP entries."
    subnets = automation_service.subnet_calculations(addresses, leases, arp)
    usage_summary = {
        "collected": bool(usage is not None and (leases is not None or arp is not None) and not usage_error),
        "checked_at": iso(utcnow()),
        "leases": len(leases or []),
        "arp_entries": len(arp or []),
        "lease_data": leases is not None,
        "arp_data": arp is not None,
        "used": sum(item["used_count"] for item in subnets),
        "free": sum(item["free_count"] for item in subnets),
        "error": usage_error,
    }
    name = (payload.name or "").strip() or f"{device.name} IP plan"
    plan = db.query(SubnetPlan).filter(SubnetPlan.device_id == device.id).first()
    if plan is None:
        plan = SubnetPlan(device_id=device.id, created_by=current_user.username, created_at=utcnow())
        db.add(plan)
    plan.name = name[:160]
    plan.subnets_json = json.dumps(subnets)
    plan.usage_json = json.dumps(usage_summary)
    plan.updated_at = utcnow()
    db.commit()
    db.refresh(plan)
    return subnet_plan_dict(plan, device.name)


@router.delete("/subnet-plans/{plan_id}", dependencies=[Depends(require_admin)])
def delete_subnet_plan(plan_id: int, db: Session = Depends(get_db)):
    plan = db.get(SubnetPlan, plan_id)
    if plan is None:
        raise HTTPException(status_code=404, detail="IP plan not found")
    db.delete(plan)
    db.commit()
    return {"ok": True}


@router.post("/diagnostics/ping")
def run_ping(payload: PingRequest, db: Session = Depends(get_db)):
    device = db.get(Device, payload.device_id)
    if device is None:
        raise HTTPException(status_code=400, detail="Device not found")
    try:
        target, resolved_host = resolve_target(payload.address)
        result = connector_for(credentials_from_device(device)).ping(
            target,
            payload.count,
            source_ip=payload.source_ip,
            source_interface=payload.source_interface,
        )
    except ValueError as exc:
        return {"ok": False, "error": str(exc)}
    except MikrotikError as exc:
        return {"ok": False, "error": exc.message}
    response = {"ok": True, "result": result}
    if resolved_host:
        response["resolved"] = {"hostname": resolved_host, "address": target}
    return response


@router.post("/diagnostics/traceroute")
def run_traceroute(payload: TracerouteRequest, db: Session = Depends(get_db)):
    device = db.get(Device, payload.device_id)
    if device is None:
        raise HTTPException(status_code=400, detail="Device not found")
    try:
        target, resolved_host = resolve_target(payload.address)
    except ValueError as exc:
        return {"ok": False, "error": str(exc)}
    creds = credentials_from_device(device)
    creds.timeout = 60.0
    try:
        result = connector_for(creds).traceroute(
            target,
            source_ip=payload.source_ip,
            source_interface=payload.source_interface,
        )
    except MikrotikError as exc:
        return {"ok": False, "error": exc.message}
    result = enrich_traceroute(result)
    db.add(
        TraceRun(
            device_id=device.id,
            target=payload.address,
            source_ip=payload.source_ip or "",
            source_interface=payload.source_interface or "",
            hops=len(result.get("rows") or []),
            rows_json=json.dumps(result.get("rows") or []),
            summary_json=json.dumps(result.get("summary") or {}),
        )
    )
    db.commit()
    response = {"ok": True, "result": result}
    if resolved_host:
        response["resolved"] = {"hostname": resolved_host, "address": target}
    return response


def _trace_dict(run: TraceRun, device_name: str | None) -> dict:
    return {
        "id": run.id,
        "device_id": run.device_id,
        "device_name": device_name,
        "target": run.target,
        "source_ip": run.source_ip,
        "source_interface": run.source_interface,
        "hops": run.hops,
        "rows": json.loads(run.rows_json or "[]"),
        "summary": json.loads(run.summary_json or "{}"),
        "created_at": iso(run.created_at),
    }


@router.get("/diagnostics/traceroutes")
def list_traceroutes(
    device_id: int | None = None,
    limit: int = Query(default=10, ge=1, le=50),
    db: Session = Depends(get_db),
):
    query = db.query(TraceRun)
    if device_id:
        query = query.filter(TraceRun.device_id == device_id)
    runs = query.order_by(TraceRun.created_at.desc(), TraceRun.id.desc()).limit(limit).all()
    device_ids = {run.device_id for run in runs}
    names = (
        {device.id: device.name for device in db.query(Device).filter(Device.id.in_(device_ids)).all()}
        if device_ids
        else {}
    )
    return [_trace_dict(run, names.get(run.device_id)) for run in runs]
