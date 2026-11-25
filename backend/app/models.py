from datetime import datetime, timezone

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    full_name: Mapped[str] = mapped_column(String(120), default="")
    email: Mapped[str] = mapped_column(String(255), default="")
    role: Mapped[str] = mapped_column(String(32), default="admin")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class Site(Base):
    __tablename__ = "sites"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    code: Mapped[str] = mapped_column(String(32), default="")
    location: Mapped[str] = mapped_column(String(255), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    devices: Mapped[list["Device"]] = relationship(back_populates="site", cascade="all, delete-orphan")


class Device(Base):
    __tablename__ = "devices"

    id: Mapped[int] = mapped_column(primary_key=True)
    site_id: Mapped[int] = mapped_column(ForeignKey("sites.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    vendor: Mapped[str] = mapped_column(String(32), default="mikrotik")
    protocol: Mapped[str] = mapped_column(String(16), default="rest")  # rest | api
    host: Mapped[str] = mapped_column(String(255))
    port: Mapped[int | None] = mapped_column(Integer, nullable=True)
    username: Mapped[str] = mapped_column(String(120), default="admin")
    password_enc: Mapped[str] = mapped_column(Text, default="")
    verify_tls: Mapped[bool] = mapped_column(Boolean, default=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    poll_interval_seconds: Mapped[int] = mapped_column(Integer, default=60)
    notes: Mapped[str] = mapped_column(Text, default="")

    status: Mapped[str] = mapped_column(String(16), default="pending")  # pending|online|offline|error
    consecutive_failures: Mapped[int] = mapped_column(Integer, default=0)
    identity: Mapped[str] = mapped_column(String(120), default="")
    board_name: Mapped[str] = mapped_column(String(120), default="")
    model: Mapped[str] = mapped_column(String(120), default="")
    serial_number: Mapped[str] = mapped_column(String(120), default="")
    routeros_version: Mapped[str] = mapped_column(String(64), default="")

    uptime_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cpu_load: Mapped[float | None] = mapped_column(Float, nullable=True)
    memory_used_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    total_memory: Mapped[int | None] = mapped_column(Integer, nullable=True)
    free_memory: Mapped[int | None] = mapped_column(Integer, nullable=True)
    temperature: Mapped[float | None] = mapped_column(Float, nullable=True)

    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_polled_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    app_traffic_status: Mapped[str] = mapped_column(String(32), default="")
    app_traffic_status_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    backup_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    backup_interval_hours: Mapped[int] = mapped_column(Integer, default=24)
    last_backup_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_backup_status: Mapped[str] = mapped_column(String(32), default="")
    last_backup_error: Mapped[str] = mapped_column(Text, default="")
    last_poll_duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_error: Mapped[str] = mapped_column(Text, default="")
    route_summary_json: Mapped[str] = mapped_column(Text, default="{}")
    route_summary_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    site: Mapped[Site] = relationship(back_populates="devices")
    interfaces: Mapped[list["Interface"]] = relationship(back_populates="device", cascade="all, delete-orphan")


class DeviceMetric(Base):
    __tablename__ = "device_metrics"
    __table_args__ = (Index("ix_device_metrics_device_ts", "device_id", "ts"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"))
    ts: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    cpu_load: Mapped[float | None] = mapped_column(Float, nullable=True)
    memory_used_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    uptime_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    temperature: Mapped[float | None] = mapped_column(Float, nullable=True)


class Interface(Base):
    __tablename__ = "interfaces"
    __table_args__ = (UniqueConstraint("device_id", "name", name="uq_interface_device_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"), index=True)
    routeros_id: Mapped[str] = mapped_column(String(32), default="")
    name: Mapped[str] = mapped_column(String(120))
    iface_type: Mapped[str] = mapped_column(String(64), default="")
    mac_address: Mapped[str] = mapped_column(String(64), default="")
    comment: Mapped[str] = mapped_column(String(255), default="")
    running: Mapped[bool] = mapped_column(Boolean, default=False)
    disabled: Mapped[bool] = mapped_column(Boolean, default=False)
    rx_bytes: Mapped[int] = mapped_column(Integer, default=0)
    tx_bytes: Mapped[int] = mapped_column(Integer, default=0)
    rx_bps: Mapped[float] = mapped_column(Float, default=0)
    tx_bps: Mapped[float] = mapped_column(Float, default=0)
    rx_errors: Mapped[int] = mapped_column(Integer, default=0)
    tx_errors: Mapped[int] = mapped_column(Integer, default=0)
    rx_drops: Mapped[int] = mapped_column(Integer, default=0)
    tx_drops: Mapped[int] = mapped_column(Integer, default=0)
    speed_bps: Mapped[int] = mapped_column(BigInteger, default=0)
    sfp_present: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    sfp_vendor: Mapped[str | None] = mapped_column(String(120), nullable=True)
    sfp_part_number: Mapped[str | None] = mapped_column(String(120), nullable=True)
    sfp_wavelength: Mapped[str | None] = mapped_column(String(32), nullable=True)
    sfp_rx_power: Mapped[float | None] = mapped_column(Float, nullable=True)
    sfp_tx_power: Mapped[float | None] = mapped_column(Float, nullable=True)
    sfp_temperature: Mapped[float | None] = mapped_column(Float, nullable=True)
    sfp_rx_loss: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    sfp_tx_fault: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    device: Mapped[Device] = relationship(back_populates="interfaces")


class TopologyLink(Base):
    """A discovered or manually declared connection between routers/neighbours."""

    __tablename__ = "topology_links"
    __table_args__ = (
        UniqueConstraint("device_id", "interface", "peer_key", name="uq_topology_link"),
        Index("ix_topology_links_site", "site_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    site_id: Mapped[int] = mapped_column(ForeignKey("sites.id", ondelete="CASCADE"), index=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"), index=True)
    interface: Mapped[str] = mapped_column(String(120), default="")
    peer_device_id: Mapped[int | None] = mapped_column(
        ForeignKey("devices.id", ondelete="SET NULL"), nullable=True
    )
    peer_interface: Mapped[str] = mapped_column(String(120), default="")
    peer_key: Mapped[str] = mapped_column(String(191))
    peer_name: Mapped[str] = mapped_column(String(160), default="")
    peer_address: Mapped[str] = mapped_column(String(64), default="")
    peer_mac: Mapped[str] = mapped_column(String(64), default="")
    peer_platform: Mapped[str] = mapped_column(String(120), default="")
    source: Mapped[str] = mapped_column(String(16), default="discovery")  # discovery | manual
    discovered_by: Mapped[str] = mapped_column(String(64), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class RouterAddress(Base):
    __tablename__ = "router_addresses"
    __table_args__ = (Index("ix_router_addresses_device", "device_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"))
    address: Mapped[str] = mapped_column(String(64))
    network: Mapped[str] = mapped_column(String(64), default="")
    interface: Mapped[str] = mapped_column(String(120), default="")
    dynamic: Mapped[bool] = mapped_column(Boolean, default=False)
    disabled: Mapped[bool] = mapped_column(Boolean, default=False)
    comment: Mapped[str] = mapped_column(String(255), default="")
    last_seen_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class NatRule(Base):
    __tablename__ = "nat_rules"
    __table_args__ = (
        UniqueConstraint("device_id", "routeros_id", name="uq_nat_rule_device_id"),
        Index("ix_nat_rules_device", "device_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"), index=True)
    routeros_id: Mapped[str] = mapped_column(String(64))
    chain: Mapped[str] = mapped_column(String(32), default="")
    action: Mapped[str] = mapped_column(String(48), default="")
    protocol: Mapped[str] = mapped_column(String(32), default="")
    src_address: Mapped[str] = mapped_column(String(64), default="")
    dst_address: Mapped[str] = mapped_column(String(64), default="")
    dst_port: Mapped[str] = mapped_column(String(64), default="")
    in_interface: Mapped[str] = mapped_column(String(120), default="")
    out_interface: Mapped[str] = mapped_column(String(120), default="")
    to_addresses: Mapped[str] = mapped_column(String(255), default="")
    to_ports: Mapped[str] = mapped_column(String(64), default="")
    comment: Mapped[str] = mapped_column(String(255), default="")
    disabled: Mapped[bool] = mapped_column(Boolean, default=False)
    dynamic: Mapped[bool] = mapped_column(Boolean, default=False)
    packets: Mapped[int] = mapped_column(BigInteger, default=0)
    bytes: Mapped[int] = mapped_column(BigInteger, default=0)
    order_index: Mapped[int] = mapped_column(Integer, default=0)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class InterfaceMetric(Base):
    __tablename__ = "interface_metrics"
    __table_args__ = (
        Index("ix_interface_metrics_device_ts", "device_id", "ts"),
        Index("ix_interface_metrics_device_name_ts", "device_id", "interface_name", "ts"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"))
    interface_name: Mapped[str] = mapped_column(String(120))
    ts: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    rx_bps: Mapped[float] = mapped_column(Float, default=0)
    tx_bps: Mapped[float] = mapped_column(Float, default=0)
    rx_bytes: Mapped[int] = mapped_column(Integer, default=0)
    tx_bytes: Mapped[int] = mapped_column(Integer, default=0)
    rx_errors: Mapped[int] = mapped_column(Integer, default=0)
    tx_errors: Mapped[int] = mapped_column(Integer, default=0)
    rx_drops: Mapped[int] = mapped_column(Integer, default=0)
    tx_drops: Mapped[int] = mapped_column(Integer, default=0)


class InterfaceTrafficHour(Base):
    """Hourly traffic rollup retained beyond the 7-day raw metric window."""

    __tablename__ = "interface_traffic_hourly"
    __table_args__ = (
        UniqueConstraint("device_id", "interface_name", "hour_ts", name="uq_traffic_hour_device_iface"),
        Index("ix_traffic_hour_hour_ts", "hour_ts"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"), index=True)
    interface_name: Mapped[str] = mapped_column(String(120))
    hour_ts: Mapped[datetime] = mapped_column(DateTime, index=True)
    rx_sum: Mapped[float] = mapped_column(Float, default=0)
    tx_sum: Mapped[float] = mapped_column(Float, default=0)
    rx_min: Mapped[float] = mapped_column(Float, default=0)
    rx_max: Mapped[float] = mapped_column(Float, default=0)
    tx_min: Mapped[float] = mapped_column(Float, default=0)
    tx_max: Mapped[float] = mapped_column(Float, default=0)
    samples: Mapped[int] = mapped_column(Integer, default=0)


class InterfaceTraffic15m(Base):
    """15-minute traffic rollup with spike-filtered statistics for forecasting."""

    __tablename__ = "interface_traffic_15m"
    __table_args__ = (
        UniqueConstraint("device_id", "interface_name", "slot_ts", name="uq_traffic_15m_device_iface"),
        Index("ix_traffic_15m_slot_ts", "slot_ts"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"), index=True)
    interface_name: Mapped[str] = mapped_column(String(120))
    slot_ts: Mapped[datetime] = mapped_column(DateTime, index=True)
    rx_avg: Mapped[float] = mapped_column(Float, default=0)
    tx_avg: Mapped[float] = mapped_column(Float, default=0)
    rx_med: Mapped[float] = mapped_column(Float, default=0)
    tx_med: Mapped[float] = mapped_column(Float, default=0)
    rx_max: Mapped[float] = mapped_column(Float, default=0)
    tx_max: Mapped[float] = mapped_column(Float, default=0)
    samples: Mapped[int] = mapped_column(Integer, default=0)
    rejected: Mapped[int] = mapped_column(Integer, default=0)


class AppTrafficSample(Base):
    """Heuristically classified throughput sampled on a router's upstream interface."""

    __tablename__ = "app_traffic_samples"
    __table_args__ = (Index("ix_app_traffic_device_ts", "device_id", "ts"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"))
    ts: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    interface_name: Mapped[str] = mapped_column(String(120), default="")
    category: Mapped[str] = mapped_column(String(24))
    rx_bps: Mapped[float] = mapped_column(Float, default=0)
    tx_bps: Mapped[float] = mapped_column(Float, default=0)


class OpticsMetric(Base):
    __tablename__ = "optics_metrics"
    __table_args__ = (
        Index("ix_optics_metrics_device_ts", "device_id", "ts"),
        Index("ix_optics_metrics_device_name_ts", "device_id", "interface_name", "ts"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"))
    interface_name: Mapped[str] = mapped_column(String(120))
    ts: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    running: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    rx_power: Mapped[float | None] = mapped_column(Float, nullable=True)
    tx_power: Mapped[float | None] = mapped_column(Float, nullable=True)
    temperature: Mapped[float | None] = mapped_column(Float, nullable=True)
    rx_loss: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    tx_fault: Mapped[bool | None] = mapped_column(Boolean, nullable=True)


class DeviceLog(Base):
    __tablename__ = "device_logs"
    __table_args__ = (
        UniqueConstraint("device_id", "ts_raw", "message", name="uq_device_log_entry"),
        Index("ix_device_logs_device_received", "device_id", "received_at"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"))
    ts_raw: Mapped[str] = mapped_column(String(64), default="")
    topic: Mapped[str] = mapped_column(String(255), default="")
    message: Mapped[str] = mapped_column(Text, default="")
    severity: Mapped[str] = mapped_column(String(16), default="info")  # info|warning|error
    received_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Incident(Base):
    __tablename__ = "incidents"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(255))
    summary: Mapped[str] = mapped_column(Text, default="")
    severity: Mapped[str] = mapped_column(String(16), default="warning")
    status: Mapped[str] = mapped_column(String(24), default="open")  # open|investigating|resolved
    site_id: Mapped[int | None] = mapped_column(ForeignKey("sites.id", ondelete="SET NULL"), nullable=True)
    device_id: Mapped[int | None] = mapped_column(ForeignKey("devices.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class Alert(Base):
    __tablename__ = "alerts"
    __table_args__ = (Index("ix_alerts_fingerprint_status", "fingerprint", "status"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    fingerprint: Mapped[str] = mapped_column(String(255))
    rule: Mapped[str] = mapped_column(String(64))
    severity: Mapped[str] = mapped_column(String(16), default="warning")
    title: Mapped[str] = mapped_column(String(255))
    message: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(24), default="open")  # open|acknowledged|resolved
    device_id: Mapped[int | None] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"), nullable=True)
    site_id: Mapped[int | None] = mapped_column(ForeignKey("sites.id", ondelete="CASCADE"), nullable=True)
    incident_id: Mapped[int | None] = mapped_column(ForeignKey("incidents.id", ondelete="SET NULL"), nullable=True)
    value: Mapped[float | None] = mapped_column(Float, nullable=True)
    threshold: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)

    device: Mapped[Device | None] = relationship(foreign_keys=[device_id])
    site: Mapped[Site | None] = relationship(foreign_keys=[site_id])


class MaintenanceWindow(Base):
    __tablename__ = "maintenance_windows"
    __table_args__ = (Index("ix_maintenance_windows_span", "starts_at", "ends_at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    reason: Mapped[str] = mapped_column(Text, default="")
    scope: Mapped[str] = mapped_column(String(16), default="device")  # device|site|all
    device_id: Mapped[int | None] = mapped_column(
        ForeignKey("devices.id", ondelete="SET NULL"), nullable=True
    )
    site_id: Mapped[int | None] = mapped_column(ForeignKey("sites.id", ondelete="SET NULL"), nullable=True)
    starts_at: Mapped[datetime] = mapped_column(DateTime)
    ends_at: Mapped[datetime] = mapped_column(DateTime)
    created_by: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class ChangeProposal(Base):
    __tablename__ = "change_proposals"

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"), index=True)
    action_type: Mapped[str] = mapped_column(String(64))
    params_json: Mapped[str] = mapped_column(Text, default="{}")
    commands_json: Mapped[str] = mapped_column(Text, default="[]")
    status: Mapped[str] = mapped_column(String(24), default="pending")  # pending|approved|applied|rejected|failed
    requested_by: Mapped[str] = mapped_column(String(64), default="")
    approved_by: Mapped[str] = mapped_column(String(64), default="")
    result: Mapped[str] = mapped_column(Text, default="")
    error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    applied_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)

    device: Mapped[Device] = relationship()


class AutomationTemplate(Base):
    __tablename__ = "automation_templates"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(Text, default="")
    body: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class SubnetPlan(Base):
    __tablename__ = "subnet_plans"

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(160), default="")
    subnets_json: Mapped[str] = mapped_column(Text, default="[]")
    usage_json: Mapped[str] = mapped_column(Text, default="{}")
    created_by: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Diagnosis(Base):
    __tablename__ = "diagnoses"

    id: Mapped[int] = mapped_column(primary_key=True)
    question: Mapped[str] = mapped_column(Text, default="")
    scope_type: Mapped[str] = mapped_column(String(16), default="network")
    site_id: Mapped[int | None] = mapped_column(ForeignKey("sites.id", ondelete="SET NULL"), nullable=True)
    device_id: Mapped[int | None] = mapped_column(ForeignKey("devices.id", ondelete="SET NULL"), nullable=True)
    result_json: Mapped[str] = mapped_column(Text, default="{}")
    created_by: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class TraceRun(Base):
    __tablename__ = "trace_runs"
    __table_args__ = (Index("ix_trace_runs_device_created", "device_id", "created_at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"))
    target: Mapped[str] = mapped_column(String(255), default="")
    source_ip: Mapped[str] = mapped_column(String(64), default="")
    source_interface: Mapped[str] = mapped_column(String(64), default="")
    hops: Mapped[int] = mapped_column(Integer, default=0)
    rows_json: Mapped[str] = mapped_column(Text, default="[]")
    summary_json: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class ConfigBackup(Base):
    """RouterOS configuration export (/export) captured over REST."""

    __tablename__ = "config_backups"
    __table_args__ = (Index("ix_config_backups_device_created", "device_id", "created_at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    trigger: Mapped[str] = mapped_column(String(16), default="manual")  # manual | scheduled
    filename: Mapped[str] = mapped_column(String(160), default="")
    size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    sha256: Mapped[str] = mapped_column(String(64), default="")
    config: Mapped[str] = mapped_column(Text, default="")


class Setting(Base):
    __tablename__ = "settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value_json: Mapped[str] = mapped_column(Text, default="{}")
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class UpstreamMonitorConfig(Base):
    __tablename__ = "upstream_monitor_configs"

    device_id: Mapped[int] = mapped_column(
        ForeignKey("devices.id", ondelete="CASCADE"), primary_key=True
    )
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    dns_servers: Mapped[str] = mapped_column(Text, default="")
    interval_seconds: Mapped[int] = mapped_column(Integer, default=60)
    loss_warning_pct: Mapped[float] = mapped_column(Float, default=20.0)
    loss_critical_pct: Mapped[float] = mapped_column(Float, default=50.0)
    latency_warning_ms: Mapped[float] = mapped_column(Float, default=150.0)
    latency_critical_ms: Mapped[float] = mapped_column(Float, default=300.0)
    upstream_interface: Mapped[str] = mapped_column(String(120), default="")
    target_override: Mapped[str] = mapped_column(String(253), default="")
    sla_availability_pct: Mapped[float] = mapped_column(Float, default=99.5)
    capacity_mbps: Mapped[float] = mapped_column(Float, default=0)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class UpstreamLinkConfig(Base):
    __tablename__ = "upstream_link_configs"
    __table_args__ = (
        UniqueConstraint("device_id", "interface", name="uq_upstream_link_device_interface"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(
        ForeignKey("devices.id", ondelete="CASCADE"), index=True
    )
    interface: Mapped[str] = mapped_column(String(120))
    purchased_mbps: Mapped[float] = mapped_column(Float, default=0)
    monitored: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class UpstreamProbe(Base):
    __tablename__ = "upstream_probes"
    __table_args__ = (
        Index("ix_upstream_probes_device_ts", "device_id", "ts"),
        Index("ix_upstream_probes_device_target_ts", "device_id", "target", "ts"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"))
    ts: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    target: Mapped[str] = mapped_column(String(253))
    target_kind: Mapped[str] = mapped_column(String(16), default="p2p")  # p2p|dns|custom
    label: Mapped[str] = mapped_column(String(120), default="")
    interface: Mapped[str] = mapped_column(String(120), default="")
    status: Mapped[str] = mapped_column(String(16), default="ok")  # ok|warning|critical|error
    sent: Mapped[int] = mapped_column(Integer, default=0)
    received: Mapped[int] = mapped_column(Integer, default=0)
    loss_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    avg_rtt_ms: Mapped[float | None] = mapped_column(Float, nullable=True)
    min_rtt_ms: Mapped[float | None] = mapped_column(Float, nullable=True)
    max_rtt_ms: Mapped[float | None] = mapped_column(Float, nullable=True)
    error: Mapped[str] = mapped_column(Text, default="")
