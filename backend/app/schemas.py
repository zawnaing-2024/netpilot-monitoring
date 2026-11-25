from datetime import datetime
from ipaddress import ip_address
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    username: str
    full_name: str
    role: str


class SiteCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    code: str = Field(default="", max_length=32)
    location: str = Field(default="", max_length=255)
    description: str = Field(default="", max_length=2000)


class SiteUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    code: str | None = Field(default=None, max_length=32)
    location: str | None = Field(default=None, max_length=255)
    description: str | None = Field(default=None, max_length=2000)


class TopologyLinkCreate(BaseModel):
    device_id: int
    interface: str = Field(min_length=1, max_length=120)
    peer_device_id: int
    peer_interface: str = Field(min_length=1, max_length=120)

    @field_validator("interface", "peer_interface")
    @classmethod
    def clean_interface(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Interface is required")
        return value


class DeviceBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    site_id: int
    protocol: Literal["rest", "api"] = "rest"
    host: str = Field(min_length=1, max_length=255)
    port: int | None = Field(default=None, ge=1, le=65535)
    username: str = Field(default="admin", max_length=120)
    password: str = Field(default="", max_length=200)
    verify_tls: bool = False
    enabled: bool = True
    poll_interval_seconds: int = Field(default=60, ge=15, le=3600)
    notes: str = Field(default="", max_length=2000)


class DeviceCreate(DeviceBase):
    pass


class DeviceUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    site_id: int | None = None
    protocol: Literal["rest", "api"] | None = None
    host: str | None = Field(default=None, min_length=1, max_length=255)
    port: int | None = Field(default=None, ge=1, le=65535)
    username: str | None = Field(default=None, max_length=120)
    password: str | None = Field(default=None, max_length=200)
    verify_tls: bool | None = None
    enabled: bool | None = None
    poll_interval_seconds: int | None = Field(default=None, ge=15, le=3600)
    notes: str | None = Field(default=None, max_length=2000)


class BackupScheduleUpdate(BaseModel):
    enabled: bool
    interval_hours: int = Field(default=24, ge=1, le=720)


class DeviceTestRequest(BaseModel):
    protocol: Literal["rest", "api"] = "rest"
    host: str = Field(min_length=1, max_length=255)
    port: int | None = Field(default=None, ge=1, le=65535)
    username: str = Field(default="admin", max_length=120)
    password: str = Field(default="", max_length=200)
    verify_tls: bool = False


class AlertAction(BaseModel):
    note: str = Field(default="", max_length=500)


class IncidentUpdate(BaseModel):
    status: Literal["open", "investigating", "resolved"]


class MaintenanceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    reason: str = Field(default="", max_length=2000)
    scope: Literal["device", "site", "all"] = "device"
    device_id: int | None = None
    site_id: int | None = None
    starts_at: datetime
    ends_at: datetime

    @model_validator(mode="after")
    def check_window(self):
        if self.ends_at <= self.starts_at:
            raise ValueError("End time must be after the start time")
        if self.scope == "device" and self.device_id is None:
            raise ValueError("A device scope needs a device")
        if self.scope == "site" and self.site_id is None:
            raise ValueError("A site scope needs a site")
        return self


class MaintenanceUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    reason: str | None = Field(default=None, max_length=2000)
    starts_at: datetime | None = None
    ends_at: datetime | None = None


class ReportSettings(BaseModel):
    enabled: bool = False
    frequency: Literal["daily", "weekly"] = "daily"
    hour_utc: int = Field(default=7, ge=0, le=23)
    recipients: str = Field(default="", max_length=1000)
    bandwidth_telegram: bool = False
    bandwidth_half_hourly: bool = True
    bandwidth_hourly: bool = True


class TroubleshootRequest(BaseModel):
    question: str = Field(default="What is wrong with my network?", max_length=2000)
    scope_type: Literal["network", "site", "device"] = "network"
    site_id: int | None = None
    device_id: int | None = None


class ProposalCreate(BaseModel):
    device_id: int
    action_type: str
    params: dict = Field(default_factory=dict)


class ScriptProposalCreate(BaseModel):
    device_id: int
    source: str = Field(min_length=1, max_length=20000)
    template_id: int | None = None


class TemplateCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=2000)
    body: str = Field(min_length=1, max_length=20000)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Template name is required")
        return value


class TemplateUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    body: str | None = Field(default=None, min_length=1, max_length=20000)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not value:
            raise ValueError("Template name is required")
        return value


class SubnetPlanCreate(BaseModel):
    device_id: int
    name: str | None = Field(default=None, max_length=160)


class TemplateUse(BaseModel):
    device_id: int
    variables: dict[str, str] = Field(default_factory=dict)


class TemplateRender(BaseModel):
    variables: dict[str, str] = Field(default_factory=dict)


def _clean_source(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    return value or None


def _clean_source_ip(value: str | None) -> str | None:
    value = _clean_source(value)
    if value is None:
        return None
    if any(ch.isspace() for ch in value):
        raise ValueError("Invalid source IP")
    return value.split("/", 1)[0]


class PingRequest(BaseModel):
    device_id: int
    address: str = Field(min_length=1, max_length=253)
    count: int = Field(default=4, ge=1, le=20)
    source_ip: str | None = Field(default=None, max_length=64)
    source_interface: str | None = Field(default=None, max_length=120)

    @field_validator("address")
    @classmethod
    def clean_address(cls, value: str) -> str:
        value = value.strip()
        if not value or any(ch.isspace() for ch in value):
            raise ValueError("Invalid address")
        return value

    @field_validator("source_ip")
    @classmethod
    def clean_source_ip(cls, value: str | None) -> str | None:
        return _clean_source_ip(value)

    @field_validator("source_interface")
    @classmethod
    def clean_source_interface(cls, value: str | None) -> str | None:
        return _clean_source(value)


class TracerouteRequest(BaseModel):
    device_id: int
    address: str = Field(min_length=1, max_length=253)
    source_ip: str | None = Field(default=None, max_length=64)
    source_interface: str | None = Field(default=None, max_length=120)

    @field_validator("address")
    @classmethod
    def clean_address(cls, value: str) -> str:
        value = value.strip()
        if not value or any(ch.isspace() for ch in value):
            raise ValueError("Invalid address")
        return value

    @field_validator("source_ip")
    @classmethod
    def clean_source_ip(cls, value: str | None) -> str | None:
        return _clean_source_ip(value)

    @field_validator("source_interface")
    @classmethod
    def clean_source_interface(cls, value: str | None) -> str | None:
        return _clean_source(value)


class ThresholdSettings(BaseModel):
    cpu_warning: float = Field(default=85, ge=1, le=100)
    cpu_critical: float = Field(default=95, ge=1, le=100)
    memory_warning: float = Field(default=90, ge=1, le=100)
    memory_critical: float = Field(default=97, ge=1, le=100)
    alert_on_interface_down: bool = True
    alert_on_interface_errors: bool = True
    alert_on_fiber_power: bool = True
    fiber_rx_warning_dbm: float = Field(default=-20, ge=-50, le=5)
    fiber_rx_critical_dbm: float = Field(default=-27, ge=-50, le=5)
    offline_after_failures: int = Field(default=2, ge=1, le=10)
    alert_on_link_utilization: bool = True
    link_util_warning_pct: float = Field(default=70, ge=1, le=100)
    link_util_critical_pct: float = Field(default=90, ge=1, le=100)


class NotificationSettings(BaseModel):
    enabled: bool = False
    telegram_enabled: bool = False
    telegram_bot_token: str = Field(default="", max_length=255)
    telegram_chat_id: str = Field(default="", max_length=128)
    telegram_site_chats: dict[str, str] = Field(default_factory=dict)
    email_enabled: bool = False
    smtp_host: str = Field(default="", max_length=255)
    smtp_port: int = Field(default=587, ge=1, le=65535)
    smtp_username: str = Field(default="", max_length=255)
    smtp_password: str = Field(default="", max_length=255)
    smtp_from: str = Field(default="", max_length=255)
    smtp_to: str = Field(default="", max_length=1000)
    email_all_users: bool = False
    smtp_tls: bool = True


class UpstreamMonitorUpdate(BaseModel):
    enabled: bool = False
    dns_servers: str = Field(default="", max_length=1000)
    interval_seconds: int = Field(default=60, ge=15, le=3600)
    loss_warning_pct: float = Field(default=20, ge=0, le=100)
    loss_critical_pct: float = Field(default=50, ge=0, le=100)
    latency_warning_ms: float = Field(default=150, ge=1, le=10000)
    latency_critical_ms: float = Field(default=300, ge=1, le=10000)
    upstream_interface: str = Field(default="", max_length=120)
    target_override: str = Field(default="", max_length=253)
    sla_availability_pct: float = Field(default=99.5, ge=50, le=100)
    capacity_mbps: float = Field(default=0, ge=0, le=100000)

    @field_validator("dns_servers")
    @classmethod
    def clean_dns_servers(cls, value: str) -> str:
        servers: list[str] = []
        for token in value.replace(";", ",").replace("\n", ",").split(","):
            token = token.strip()
            if not token:
                continue
            try:
                address = str(ip_address(token))
            except ValueError as exc:
                raise ValueError(f"Invalid DNS server address: {token}") from exc
            if address not in servers:
                servers.append(address)
        return ", ".join(servers)

    @field_validator("upstream_interface")
    @classmethod
    def clean_interface(cls, value: str) -> str:
        return value.strip()

    @field_validator("target_override")
    @classmethod
    def clean_target_override(cls, value: str) -> str:
        value = value.strip()
        if not value:
            return ""
        try:
            return str(ip_address(value))
        except ValueError as exc:
            raise ValueError("Upstream target must be an IP address") from exc

    @model_validator(mode="after")
    def check_thresholds(self):
        if self.loss_warning_pct >= self.loss_critical_pct:
            raise ValueError("Loss warning threshold must be below the critical threshold")
        if self.latency_warning_ms >= self.latency_critical_ms:
            raise ValueError("Latency warning threshold must be below the critical threshold")
        return self


class UpstreamFeedback(BaseModel):
    interface: str = Field(min_length=1, max_length=120)
    is_upstream: bool


class UpstreamLinkUpdate(BaseModel):
    interface: str = Field(min_length=1, max_length=120)
    purchased_mbps: float = Field(default=0, ge=0, le=100000)
    monitored: bool = True

    @field_validator("interface")
    @classmethod
    def clean_interface(cls, value: str) -> str:
        return value.strip()


class UpstreamLinksUpdate(BaseModel):
    links: list[UpstreamLinkUpdate] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def check_unique(self):
        seen = set()
        for link in self.links:
            if link.interface in seen:
                raise ValueError(f"Duplicate link: {link.interface}")
            seen.add(link.interface)
        return self



class RolePermissions(BaseModel):
    dashboard: bool
    noc: bool
    sites: bool
    devices: bool
    upstream: bool
    alerts: bool
    incidents: bool
    maintenance: bool
    troubleshoot: bool
    reports: bool
    devices_manage: bool
    noc_board_manage: bool
    settings: bool
    settings_manage: bool
    alerts_manage: bool


class PermissionMatrix(BaseModel):
    operator: RolePermissions
    networkadmin: RolePermissions
    viewer: RolePermissions
