import json
from datetime import datetime

ALERT_SEVERITIES = ("info", "warning", "critical")


def iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return dt.replace(microsecond=0).isoformat() + "Z"


def site_dict(site) -> dict:
    return {
        "id": site.id,
        "name": site.name,
        "code": site.code,
        "location": site.location,
        "description": site.description,
        "created_at": iso(site.created_at),
    }


def device_dict(device, include_secret: bool = False) -> dict:
    data = {
        "id": device.id,
        "site_id": device.site_id,
        "site_name": device.site.name if device.site else None,
        "name": device.name,
        "vendor": device.vendor,
        "protocol": device.protocol,
        "host": device.host,
        "port": device.port,
        "username": device.username,
        "verify_tls": device.verify_tls,
        "enabled": device.enabled,
        "poll_interval_seconds": device.poll_interval_seconds,
        "notes": device.notes,
        "status": device.status,
        "consecutive_failures": device.consecutive_failures,
        "identity": device.identity,
        "board_name": device.board_name,
        "model": device.model,
        "serial_number": device.serial_number,
        "routeros_version": device.routeros_version,
        "uptime_seconds": device.uptime_seconds,
        "cpu_load": device.cpu_load,
        "memory_used_pct": device.memory_used_pct,
        "total_memory": device.total_memory,
        "free_memory": device.free_memory,
        "temperature": device.temperature,
        "last_seen_at": iso(device.last_seen_at),
        "last_polled_at": iso(device.last_polled_at),
        "backup_enabled": bool(device.backup_enabled),
        "backup_interval_hours": int(device.backup_interval_hours or 24),
        "last_backup_at": iso(device.last_backup_at),
        "last_backup_status": device.last_backup_status or "",
        "last_backup_error": device.last_backup_error or "",
        "last_poll_duration_ms": device.last_poll_duration_ms,
        "last_error": device.last_error,
        "route_summary": json.loads(device.route_summary_json or "{}"),
        "route_summary_at": iso(device.route_summary_at),
        "created_at": iso(device.created_at),
    }
    if include_secret:
        data["password_set"] = bool(device.password_enc)
    return data


def interface_dict(iface) -> dict:
    return {
        "id": iface.id,
        "device_id": iface.device_id,
        "routeros_id": iface.routeros_id,
        "name": iface.name,
        "type": iface.iface_type,
        "mac_address": iface.mac_address,
        "comment": iface.comment,
        "running": iface.running,
        "disabled": iface.disabled,
        "rx_bytes": iface.rx_bytes,
        "tx_bytes": iface.tx_bytes,
        "rx_bps": iface.rx_bps,
        "tx_bps": iface.tx_bps,
        "rx_errors": iface.rx_errors,
        "tx_errors": iface.tx_errors,
        "rx_drops": iface.rx_drops,
        "tx_drops": iface.tx_drops,
        "speed_bps": iface.speed_bps or 0,
        "sfp_present": bool(iface.sfp_present),
        "sfp_vendor": iface.sfp_vendor or "",
        "sfp_part_number": iface.sfp_part_number or "",
        "sfp_wavelength": iface.sfp_wavelength or "",
        "sfp_rx_power": iface.sfp_rx_power,
        "sfp_tx_power": iface.sfp_tx_power,
        "sfp_temperature": iface.sfp_temperature,
        "sfp_rx_loss": bool(iface.sfp_rx_loss),
        "sfp_tx_fault": bool(iface.sfp_tx_fault),
        "last_seen_at": iso(iface.last_seen_at),
    }


def address_dict(address) -> dict:
    return {
        "id": address.id,
        "address": address.address,
        "network": address.network,
        "interface": address.interface,
        "dynamic": address.dynamic,
        "disabled": address.disabled,
        "comment": address.comment,
        "last_seen_at": iso(address.last_seen_at),
    }


def route_dict(route) -> dict:
    return {
        "dst_address": route.dst_address,
        "gateway": route.gateway,
        "distance": route.distance,
        "active": route.active,
        "dynamic": route.dynamic,
        "disabled": route.disabled,
        "static": route.static,
        "connect": route.connect,
        "pref_src": route.pref_src,
        "routing_table": route.routing_table,
        "comment": route.comment,
        "protocol": route.protocol,
    }


def nat_rule_dict(rule) -> dict:
    return {
        "id": rule.id,
        "routeros_id": rule.routeros_id,
        "chain": rule.chain,
        "action": rule.action,
        "protocol": rule.protocol,
        "src_address": rule.src_address,
        "dst_address": rule.dst_address,
        "dst_port": rule.dst_port,
        "in_interface": rule.in_interface,
        "out_interface": rule.out_interface,
        "to_addresses": rule.to_addresses,
        "to_ports": rule.to_ports,
        "comment": rule.comment,
        "disabled": rule.disabled,
        "dynamic": rule.dynamic,
        "packets": rule.packets,
        "bytes": rule.bytes,
        "order_index": rule.order_index,
        "last_seen_at": iso(rule.last_seen_at),
    }


def log_dict(entry) -> dict:
    return {
        "id": entry.id,
        "device_id": entry.device_id,
        "time": entry.ts_raw,
        "topic": entry.topic,
        "message": entry.message,
        "severity": entry.severity,
        "received_at": iso(entry.received_at),
    }


def alert_dict(alert) -> dict:
    return {
        "id": alert.id,
        "rule": alert.rule,
        "severity": alert.severity,
        "title": alert.title,
        "message": alert.message,
        "status": alert.status,
        "device_id": alert.device_id,
        "device_name": alert.device.name if getattr(alert, "device", None) else None,
        "site_id": alert.site_id,
        "site_name": alert.site.name if getattr(alert, "site", None) else None,
        "incident_id": alert.incident_id,
        "value": alert.value,
        "threshold": alert.threshold,
        "created_at": iso(alert.created_at),
        "last_seen_at": iso(alert.last_seen_at),
        "acknowledged_at": iso(alert.acknowledged_at),
        "resolved_at": iso(alert.resolved_at),
    }


def incident_dict(incident, alert_count: int = 0) -> dict:
    return {
        "id": incident.id,
        "title": incident.title,
        "summary": incident.summary,
        "severity": incident.severity,
        "status": incident.status,
        "site_id": incident.site_id,
        "device_id": incident.device_id,
        "alert_count": alert_count,
        "created_at": iso(incident.created_at),
        "updated_at": iso(incident.updated_at),
        "resolved_at": iso(incident.resolved_at),
    }


def maintenance_dict(window, state: str, device_name: str | None = None, site_name: str | None = None) -> dict:
    return {
        "id": window.id,
        "name": window.name,
        "reason": window.reason,
        "scope": window.scope,
        "device_id": window.device_id,
        "device_name": device_name,
        "site_id": window.site_id,
        "site_name": site_name,
        "starts_at": iso(window.starts_at),
        "ends_at": iso(window.ends_at),
        "state": state,
        "created_by": window.created_by,
        "created_at": iso(window.created_at),
    }


def proposal_dict(proposal, device=None) -> dict:
    return {
        "id": proposal.id,
        "device_id": proposal.device_id,
        "device_name": device.name if device is not None else None,
        "action_type": proposal.action_type,
        "params": json.loads(proposal.params_json or "{}"),
        "commands": json.loads(proposal.commands_json or "[]"),
        "status": proposal.status,
        "requested_by": proposal.requested_by,
        "approved_by": proposal.approved_by,
        "result": proposal.result,
        "error": proposal.error,
        "created_at": iso(proposal.created_at),
        "updated_at": iso(proposal.updated_at),
        "applied_at": iso(proposal.applied_at),
    }


def automation_template_dict(template) -> dict:
    from .services.automation import template_variables

    return {
        "id": template.id,
        "name": template.name,
        "description": template.description,
        "body": template.body,
        "variables": template_variables(template.body),
        "created_by": template.created_by,
        "created_at": iso(template.created_at),
        "updated_at": iso(template.updated_at),
    }


def subnet_plan_dict(plan, device_name: str | None = None) -> dict:
    return {
        "id": plan.id,
        "device_id": plan.device_id,
        "device_name": device_name,
        "name": plan.name,
        "subnets": json.loads(plan.subnets_json or "[]"),
        "usage": json.loads(plan.usage_json or "{}"),
        "created_by": plan.created_by,
        "created_at": iso(plan.created_at),
        "updated_at": iso(plan.updated_at),
    }


def diagnosis_dict(diagnosis) -> dict:
    return {
        "id": diagnosis.id,
        "question": diagnosis.question,
        "scope_type": diagnosis.scope_type,
        "site_id": diagnosis.site_id,
        "device_id": diagnosis.device_id,
        "result": json.loads(diagnosis.result_json or "{}"),
        "created_by": diagnosis.created_by,
        "created_at": iso(diagnosis.created_at),
    }


def config_backup_dict(backup) -> dict:
    return {
        "id": backup.id,
        "device_id": backup.device_id,
        "created_at": iso(backup.created_at),
        "trigger": backup.trigger,
        "filename": backup.filename,
        "size_bytes": backup.size_bytes,
        "sha256": backup.sha256,
    }
