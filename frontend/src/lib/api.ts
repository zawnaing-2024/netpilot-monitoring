export type Site = {
  id: number;
  name: string;
  code: string;
  location: string;
  description: string;
  device_count: number;
  online_count: number;
  offline_count: number;
  open_alerts: number;
  created_at: string;
};

export type TopologyNode = {
  id: string;
  kind: "router" | "external";
  device_id: number | null;
  name: string;
  status: string;
  address: string;
  model: string;
  site_name: string;
  open_alerts: number;
};

export type TopologyEdge = {
  id: string;
  source: string;
  target: string;
  source_interface: string;
  target_interface: string;
  mode: "discovered" | "manual";
  status: "up" | "down" | "unknown";
  shared_segment: boolean;
  peer_name: string;
  peer_address: string;
  last_seen_at: string | null;
  source_interface_known: boolean;
  target_interface_known: boolean;
  source_speed_bps: number;
  target_speed_bps: number;
  source_rx_bps: number;
  source_tx_bps: number;
  target_rx_bps: number;
  target_tx_bps: number;
  source_util_pct: number | null;
  target_util_pct: number | null;
};

export type TopologyLinkRecord = {
  id: number;
  device_id: number;
  device_name: string;
  interface: string;
  peer_device_id: number | null;
  peer_device_name: string | null;
  peer_interface: string;
  peer_name: string;
  peer_address: string;
  peer_mac: string;
  peer_platform: string;
  source: "discovery" | "manual";
  discovered_by: string;
  last_seen_at: string | null;
};

export type SiteTopology = {
  site: Pick<Site, "id" | "name" | "code" | "location" | "description" | "created_at">;
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  links: TopologyLinkRecord[];
  discovered_at: string | null;
  counts: { routers: number; external: number; links: number; down: number };
};

export type SiteTopologyDiscovery = SiteTopology & {
  discovery: {
    devices: { device_id: number; name: string; ok: boolean; error: string; neighbors: number }[];
    scanned_at: string;
  };
};

export type DeviceStatus = "pending" | "online" | "offline" | "error";

export type InterfaceInfo = {
  id: number;
  device_id: number;
  routeros_id: string;
  name: string;
  type: string;
  mac_address: string;
  comment: string;
  running: boolean;
  disabled: boolean;
  rx_bytes: number;
  tx_bytes: number;
  rx_bps: number;
  tx_bps: number;
  rx_errors: number;
  tx_errors: number;
  rx_drops: number;
  tx_drops: number;
  speed_bps: number;
  sfp_present: boolean;
  sfp_vendor: string;
  sfp_part_number: string;
  sfp_wavelength: string;
  sfp_rx_power: number | null;
  sfp_tx_power: number | null;
  sfp_temperature: number | null;
  sfp_rx_loss: boolean;
  sfp_tx_fault: boolean;
  last_seen_at: string | null;
};

export type RouterAddress = {
  id: number;
  address: string;
  network: string;
  interface: string;
  dynamic: boolean;
  disabled: boolean;
  comment: string;
  last_seen_at: string | null;
};

export type RouterRoute = {
  dst_address: string;
  gateway: string;
  distance: number | null;
  active: boolean;
  dynamic: boolean;
  disabled: boolean;
  static: boolean;
  connect: boolean;
  pref_src: string;
  routing_table: string;
  comment: string;
  protocol: string;
};

export type RouteTable = {
  routes: RouterRoute[];
  count: number;
  total: number;
  truncated: boolean;
  fetched_at: string;
  cached: boolean;
};

export type NatRule = {
  id: number;
  routeros_id: string;
  chain: string;
  action: string;
  protocol: string;
  src_address: string;
  dst_address: string;
  dst_port: string;
  in_interface: string;
  out_interface: string;
  to_addresses: string;
  to_ports: string;
  comment: string;
  disabled: boolean;
  dynamic: boolean;
  packets: number;
  bytes: number;
  order_index: number;
  last_seen_at: string | null;
};

export type NatSummary = {
  total: number;
  enabled: number;
  disabled: number;
  dynamic: number;
  packets: number;
  bytes: number;
  actions: Record<string, number>;
  chains: Record<string, number>;
};

export type DeviceNat = {
  device_id: number;
  device_name: string;
  rules: NatRule[];
  summary: NatSummary;
  synced_at: string | null;
};

export type RouteSummary = {
  total?: number;
  active?: number;
  disabled?: number;
  dynamic?: number;
  static?: number;
  connected?: number;
  protocols?: Record<string, number>;
};

export type InterfaceSummary = {
  total: number;
  up: number;
  down: number;
  disabled: number;
  fiber: number;
  errors: number;
  drops: number;
};

export type DeviceNetworkSummary = {
  device_id: number;
  name: string;
  site_name: string | null;
  status: string;
  nat: NatSummary;
  routes: RouteSummary;
  route_summary_at: string | null;
  interfaces: InterfaceSummary;
};

export type FleetNetworkOverview = {
  generated_at: string;
  totals: {
    devices: number;
    nat_rules: number;
    nat_enabled: number;
    nat_packets: number;
    nat_bytes: number;
    nat_actions: Record<string, number>;
    routes: number;
    routes_active: number;
    route_protocols: Record<string, number>;
    interfaces: number;
    interfaces_up: number;
    interfaces_down: number;
    interfaces_fiber: number;
  };
  devices: DeviceNetworkSummary[];
};

export type UpstreamCandidate = {
  interface: string;
  type: string;
  addresses: string[];
  running: boolean;
  confidence: number;
  score: number;
  gateway: string;
  p2p_ip: string;
  pref_src: string;
  reasons: string[];
};

export type UpstreamDetection = {
  detected_at: string;
  primary: UpstreamCandidate | null;
  candidates: UpstreamCandidate[];
  model: {
    version: number;
    feedback_count: number;
    features: string[];
    feature_labels: Record<string, string>;
  };
  route_error: string;
};

export type UpstreamProbe = {
  ts: string;
  target: string;
  kind: "p2p" | "dns" | "custom" | string;
  label: string;
  interface: string;
  status: "ok" | "warning" | "critical" | "error" | string;
  sent: number;
  received: number;
  loss_pct: number | null;
  avg_rtt_ms: number | null;
  min_rtt_ms?: number | null;
  max_rtt_ms?: number | null;
  error: string;
};

export type UpstreamTarget = {
  target: string;
  kind: "p2p" | "dns" | "custom" | string;
  label: string;
  interface: string;
  latest: UpstreamProbe | null;
  status: string;
};

export type UpstreamSeriesPoint = {
  ts: string;
  target: string;
  loss_pct: number | null;
  avg_rtt_ms: number | null;
  min_rtt_ms?: number | null;
  max_rtt_ms?: number | null;
  status: string;
};

export type UpstreamConfig = {
  enabled: boolean;
  dns_servers: string;
  interval_seconds: number;
  loss_warning_pct: number;
  loss_critical_pct: number;
  latency_warning_ms: number;
  latency_critical_ms: number;
  upstream_interface: string;
  target_override: string;
  sla_availability_pct: number;
  capacity_mbps: number;
  source: "auto" | "manual";
};

export type UpstreamConfigInput = Omit<UpstreamConfig, "source">;

export type UpstreamLinkInput = {
  interface: string;
  purchased_mbps: number;
  monitored: boolean;
};

export type UpstreamDailyTotals = {
  sent: number;
  received: number;
  lost: number;
  loss_pct: number | null;
  avg_rtt_ms: number | null;
  min_rtt_ms: number | null;
  peak_rtt_ms: number | null;
  samples: number;
  errors: number;
};

export type UpstreamDailyTarget = UpstreamDailyTotals & {
  target: string;
  label: string;
  kind: string;
  interface: string;
  buckets: UpstreamDailyBucket[];
};

export type UpstreamDailyBucket = UpstreamDailyTotals & { ts: string };

export type UpstreamDaily = {
  start: string;
  end: string;
  bucket_seconds: number;
  totals: UpstreamDailyTotals;
  targets: UpstreamDailyTarget[];
  buckets: UpstreamDailyBucket[];
};

export type FleetUpstreamDevice = UpstreamDailyTotals & {
  device_id: number;
  name: string;
  site_id: number;
  site_name: string | null;
  status: string;
  enabled: boolean;
  interface: string;
  optical: boolean;
  targets: string[];
  loss_warning_pct: number;
  loss_critical_pct: number;
  latency_warning_ms: number;
  latency_critical_ms: number;
  sla: UpstreamSlaCheck;
  buckets: UpstreamDailyBucket[];
  target_breakdown: FleetUpstreamTarget[];
};

export type FleetUpstreamTarget = UpstreamDailyTarget & { sla: UpstreamSlaCheck };

export type FleetUpstreamDaily = {
  start: string;
  end: string;
  bucket_seconds: number;
  generated_at: string;
  totals: UpstreamDailyTotals;
  devices: FleetUpstreamDevice[];
};

export type UpstreamSlaCheck = {
  state: "meets" | "breach" | "unknown" | string;
  availability_target_pct: number;
  availability_pct: number | null;
  availability_ok: boolean | null;
  loss_limit_pct: number;
  loss_ok: boolean | null;
  latency_limit_ms: number;
  latency_ok: boolean | null;
};

export type UpstreamSlaTarget = UpstreamDailyTotals &
  UpstreamSlaCheck & {
    target: string;
    label: string;
    kind: string;
    interface: string;
  };

export type UpstreamSlaWindow = {
  start: string;
  end: string;
  overall: UpstreamSlaCheck;
  targets: UpstreamSlaTarget[];
};

export type UpstreamSla = {
  generated_at: string;
  windows: { "24h": UpstreamSlaWindow; "7d": UpstreamSlaWindow };
};

export type UpstreamLink = {
  interface: string;
  speed_bps: number;
  purchased_mbps: number | null;
  physical_mbps: number | null;
  rx_bps: number;
  tx_bps: number;
  utilization_pct: number | null;
  over_capacity: boolean;
  peak_24h_pct: number | null;
  warning_pct: number;
  critical_pct: number;
  alerting: boolean;
  speed_source: "interface" | "manual" | null;
  role?: "primary" | "secondary" | string;
  monitored?: boolean;
  addresses?: string[];
  gateway?: string;
  p2p_ip?: string;
  confidence?: number | null;
  diagnosis: {
    side: "upstream" | "ours" | "none" | "unknown" | string;
    severity: "ok" | "warning" | "critical" | "unknown" | string;
    headline: string;
    detail: string;
    actions: string[];
    evidence: {
      loss_pct: number | null;
      rtt_ms: number | null;
      degraded_targets: number;
      targets: number;
      interface_errors: boolean;
    };
  };
};

export type UpstreamPayload = {
  detection: UpstreamDetection;
  config: UpstreamConfig;
  effective_interface: string;
  targets: UpstreamTarget[];
  link: UpstreamLink | null;
  links: UpstreamLink[];
  sla: UpstreamSla;
  status: {
    state: "ok" | "warning" | "critical" | "unknown" | "disabled" | "unconfigured" | string;
    checked_at: string | null;
    targets: number;
    degraded_targets: number;
  };
  series: UpstreamSeriesPoint[];
};

export type Device = {
  id: number;
  site_id: number;
  site_name: string | null;
  name: string;
  vendor: string;
  protocol: "rest" | "api";
  host: string;
  port: number | null;
  username: string;
  verify_tls: boolean;
  enabled: boolean;
  poll_interval_seconds: number;
  notes: string;
  status: DeviceStatus;
  consecutive_failures: number;
  identity: string;
  board_name: string;
  model: string;
  serial_number: string;
  routeros_version: string;
  uptime_seconds: number | null;
  cpu_load: number | null;
  memory_used_pct: number | null;
  total_memory: number | null;
  free_memory: number | null;
  temperature: number | null;
  last_seen_at: string | null;
  last_polled_at: string | null;
  backup_enabled: boolean;
  backup_interval_hours: number;
  last_backup_at: string | null;
  last_backup_status: "ok" | "error" | "";
  last_backup_error: string;
  last_poll_duration_ms: number | null;
  last_error: string;
  route_summary?: RouteSummary;
  route_summary_at?: string | null;
  created_at: string;
  password_set?: boolean;
  interfaces?: InterfaceInfo[];
  addresses?: RouterAddress[];
  open_alerts?: number;
};

export type ConfigBackup = {
  id: number;
  device_id: number;
  created_at: string;
  trigger: "manual" | "scheduled";
  filename: string;
  size_bytes: number;
  sha256: string;
};

export type ConfigBackupDetail = ConfigBackup & { config: string };

export type Alert = {
  id: number;
  rule: string;
  severity: "info" | "warning" | "critical";
  title: string;
  message: string;
  status: "open" | "acknowledged" | "resolved";
  device_id: number | null;
  device_name: string | null;
  site_id: number | null;
  site_name: string | null;
  incident_id: number | null;
  value: number | null;
  threshold: number | null;
  created_at: string;
  last_seen_at: string;
  acknowledged_at: string | null;
  resolved_at: string | null;
};

export type Incident = {
  id: number;
  title: string;
  summary: string;
  severity: string;
  status: "open" | "investigating" | "resolved";
  site_id: number | null;
  device_id: number | null;
  alert_count: number;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  device_name?: string | null;
  site_name?: string | null;
  alerts?: Alert[];
};

export type MaintenanceWindow = {
  id: number;
  name: string;
  reason: string;
  scope: "device" | "site" | "all";
  device_id: number | null;
  device_name: string | null;
  site_id: number | null;
  site_name: string | null;
  starts_at: string;
  ends_at: string;
  state: "scheduled" | "active" | "ended";
  created_by: string;
  created_at: string;
};

export type ReportDeviceRow = {
  device_id: number;
  device: string;
  site: string | null;
  status: DeviceStatus;
  probes: number;
  sent: number;
  received: number;
  lost: number;
  loss_pct: number | null;
  avg_rtt_ms: number | null;
  peak_rtt_ms: number | null;
  worst_target: string | null;
  worst_loss_pct: number | null;
  worst_rtt_ms: number | null;
  alerts_opened: number;
  critical_alerts: number;
  warning_alerts: number;
  fiber_alerts: number;
  open_alerts: number;
  interfaces_down: number;
};

export type DailyReport = {
  start: string;
  days: number;
  generated_at: string;
  totals: {
    devices: number;
    reporting_devices: number;
    probes: number;
    sent: number;
    received: number;
    lost: number;
    loss_pct: number | null;
    alerts_opened: number;
    critical_alerts: number;
    interfaces_down: number;
    worst_loss_device: string | null;
    worst_loss_pct: number | null;
  };
  devices: ReportDeviceRow[];
};

export type ReportSettings = {
  enabled: boolean;
  frequency: "daily" | "weekly";
  hour_utc: number;
  recipients: string;
  last_sent: string;
  bandwidth_telegram: boolean;
  bandwidth_half_hourly: boolean;
  bandwidth_hourly: boolean;
};

export type LogEntry = {
  id: number;
  device_id: number;
  time: string;
  topic: string;
  message: string;
  severity: "info" | "warning" | "error";
  received_at: string;
};

export type DeviceMetricPoint = {
  ts: string;
  cpu_load: number | null;
  memory_used_pct: number | null;
  uptime_seconds: number | null;
  temperature: number | null;
};

export type TrafficPoint = {
  ts: string;
  rx_avg: number | null;
  rx_min: number | null;
  rx_max: number | null;
  tx_avg: number | null;
  tx_min: number | null;
  tx_max: number | null;
  samples: number;
};

export type TrafficSummarySide = {
  current: number;
  avg: number | null;
  min: number | null;
  max: number | null;
};

export type TrafficSeries = {
  interface: string;
  start: string;
  end: string;
  bucket_seconds: number;
  source: "raw" | "hourly";
  speed_bps: number;
  summary: { rx: TrafficSummarySide; tx: TrafficSummarySide };
  points: TrafficPoint[];
};

export type TrafficCategoryKey = "fiber" | "rj45" | "pppoe" | "vlan" | "bond" | "other";

export type FleetTrafficCategory = {
  key: TrafficCategoryKey;
  label: string;
  interface_count: number;
  link_bps: number;
  summary: { rx: TrafficSummarySide; tx: TrafficSummarySide };
  points: TrafficPoint[];
};

export type FleetTraffic = {
  start: string;
  end: string;
  bucket_seconds: number;
  source: "raw" | "hourly";
  categories: FleetTrafficCategory[];
};

export type OpticsRange = "day" | "month" | "year";

export type OpticsPoint = {
  ts: string;
  rx_avg: number | null;
  rx_min: number | null;
  rx_max: number | null;
  tx_avg: number | null;
  tx_min: number | null;
  tx_max: number | null;
  temp_avg: number | null;
  samples: number;
};

export type Dashboard = {
  generated_at: string;
  stats: {
    devices_total: number;
    devices_online: number;
    devices_offline: number;
    devices_pending: number;
    sites_total: number;
    alerts_open: number;
    alerts_critical: number;
    alerts_acknowledged: number;
    incidents_open: number;
    logs_24h: number;
    logs_warning_24h: number;
    logs_error_24h: number;
  };
  sites: Site[];
  devices: Device[];
  recent_alerts: Alert[];
  traffic: { ts: string; rx_bps: number; tx_bps: number }[];
  cpu_series: { ts: string; cpu: number | null; memory: number | null }[];
  top_talkers: {
    device_id: number;
    device_name: string | null;
    interface: string;
    rx_bps: number;
    tx_bps: number;
    running: boolean;
  }[];
};

export type NocDeviceRow = {
  id: number;
  name: string;
  site_name: string | null;
  status: string;
  enabled: boolean;
  poll_interval_seconds: number;
  last_polled_at: string | null;
  last_seen_at: string | null;
  uptime_seconds: number | null;
  cpu_load: number | null;
  memory_used_pct: number | null;
  temperature: number | null;
  open_alerts: number;
  critical_alerts: number;
  in_maintenance: boolean;
  poll_stale: boolean;
  backup_enabled: boolean;
  last_backup_at: string | null;
  backup_status: string;
  backup_age_hours: number | null;
  backup_stale: boolean;
  availability_pct: number | null;
  samples: number;
  gaps: number;
  collector_gaps: number;
  reboots: number;
  max_gap_seconds: number | null;
  monitored_seconds: number;
};

export type NocMaintenanceWindow = {
  id: number;
  name: string;
  reason: string;
  scope: string;
  device_id: number | null;
  device_name: string | null;
  site_id: number | null;
  site_name: string | null;
  starts_at: string;
  ends_at: string;
  created_by: string;
  remaining_seconds?: number;
  starts_in_seconds?: number;
};

export type NocOverview = {
  generated_at: string;
  window: { hours: number; start: string; end: string };
  sla: {
    availability_pct: number | null;
    devices_total: number;
    devices_enabled: number;
    devices_reporting: number;
    devices_online: number;
    devices_offline: number;
    gaps: number;
    collector_gaps: number;
    reboots: number;
    monitored_seconds: number;
  };
  devices: NocDeviceRow[];
  alerts: {
    open: number;
    acknowledged: number;
    suppressed: number;
    critical: number;
    oldest_age_seconds: number | null;
    mtta_seconds: number | null;
    mttr_seconds: number | null;
    acked_count: number;
    resolved_count: number;
    aging: { label: string; count: number }[];
    by_rule: { rule: string; count: number }[];
    upstream_degraded: {
      device_id: number | null;
      device_name: string | null;
      severity: string;
      targets: number;
      since: string | null;
    }[];
  };
  incidents: {
    id: number;
    title: string;
    severity: string;
    status: string;
    device_id: number | null;
    device_name: string | null;
    site_name: string | null;
    created_at: string;
    age_seconds: number;
  }[];
  maintenance: { active: NocMaintenanceWindow[]; upcoming: NocMaintenanceWindow[] };
  links: {
    down: {
      device_id: number;
      device_name: string;
      interface: string;
      iface_type: string;
      comment: string;
      last_seen_at: string | null;
    }[];
    down_count: number;
    optic_faults: {
      device_id: number;
      device_name: string;
      interface: string;
      rx_power: number | null;
      tx_power: number | null;
      rx_loss: boolean;
      tx_fault: boolean;
    }[];
    optic_fault_count: number;
  };
  logs: {
    window_hours: number;
    warning: number;
    error: number;
    top_devices: { device_id: number; device_name: string; warning: number; error: number }[];
  };
  backups: {
    stale: {
      device_id: number;
      device_name: string;
      age_hours: number | null;
      status: string;
    }[];
    stale_count: number;
  };
};

export type NocGraph = {
  id: string;
  kind: "traffic" | "ping";
  device_id: number;
  interface: string;
  target: string;
  label: string;
  range: string;
  custom_start: string;
  custom_end: string;
};

export type NocBoard = { graphs: NocGraph[] };

export type AppTrafficCategory = { id: string; label: string };

export type AppTrafficTrendPoint = {
  hour: string;
  total_bps: number;
  categories: Record<string, number>;
};

export type AppTrafficDevice = {
  device_id: number;
  device_name: string;
  site_name: string | null;
  routeros_version: string;
  status: string;
  status_at: string | null;
  interface_name: string | null;
  sampled_at: string | null;
  total_bps: number;
  categories: Record<string, number>;
  volume_bytes: Record<string, number>;
  total_bytes: number;
  trend: AppTrafficTrendPoint[];
};

export type AppTrafficSnapshot = {
  categories: AppTrafficCategory[];
  devices: AppTrafficDevice[];
};

export type Finding = {
  severity: "info" | "warning" | "critical";
  title: string;
  detail: string;
  device_id?: number | null;
  device_name?: string | null;
  site_name?: string | null;
  evidence: string[];
  recommendation?: string;
  keywords?: Record<string, number>;
};

export type RootCause = {
  cause: string;
  confidence: number;
  reasoning: string;
  related_devices: string[];
};

export type Recommendation = {
  title: string;
  detail: string;
  command?: string;
};

export type Diagnosis = {
  id?: number;
  generated_at: string;
  engine: string;
  question: string;
  summary: string;
  health: "critical" | "degraded" | "healthy";
  scope: {
    type: string;
    site_id: number | null;
    site_name: string | null;
    device_id: number | null;
    device_name: string | null;
    devices: number;
  };
  stats: {
    devices: number;
    online: number;
    offline: number;
    open_alerts: number;
    critical_alerts: number;
    open_incidents: number;
  };
  findings: Finding[];
  root_causes: RootCause[];
  recommendations: Recommendation[];
  llm: { enabled: boolean; provider: string; note: string };
};

export type DiagnosisHistoryItem = {
  id: number;
  question: string;
  scope_type: string;
  site_id: number | null;
  device_id: number | null;
  result: Diagnosis;
  created_by: string;
  created_at: string;
};

export type Proposal = {
  id: number;
  device_id: number;
  device_name: string | null;
  action_type: string;
  params: Record<string, unknown>;
  commands: string[];
  status: "pending" | "approved" | "applied" | "rejected" | "failed";
  requested_by: string;
  approved_by: string;
  result: string;
  error: string;
  created_at: string;
  updated_at: string;
  applied_at: string | null;
};

export type ActionParam = {
  name: string;
  label: string;
  type: "text" | "boolean" | "list";
  required: boolean;
  placeholder?: string;
  default?: unknown;
};

export type ActionType = {
  type: string;
  label: string;
  description: string;
  risk: "low" | "medium";
  params: ActionParam[];
};

export type AutomationTemplate = {
  id: number;
  name: string;
  description: string;
  body: string;
  variables: string[];
  created_by: string;
  created_at: string;
  updated_at: string;
};

export type UsedAddress = {
  ip: string;
  sources: string[];
  hostname: string;
  mac: string;
  interface: string;
};

export type FreeRange = {
  first: string;
  last: string;
  count: number;
};

export type SubnetCalculation = {
  address: string;
  ip: string;
  interface: string;
  network: string;
  cidr: string;
  prefix: number;
  first: string;
  last: string;
  broadcast: string;
  usable: number;
  used?: UsedAddress[];
  used_count?: number;
  free_count?: number;
  free_ranges?: FreeRange[];
  free_range_total?: number;
  free_ranges_truncated?: boolean;
};

export type SubnetUsage = {
  collected?: boolean;
  checked_at?: string;
  leases?: number;
  arp_entries?: number;
  lease_data?: boolean;
  arp_data?: boolean;
  used?: number;
  free?: number;
  error?: string;
};

export type SubnetPlan = {
  id: number;
  device_id: number;
  device_name: string | null;
  name: string;
  subnets: SubnetCalculation[];
  usage?: SubnetUsage;
  created_by: string;
  created_at: string;
  updated_at: string;
};

export type DiagnosticResult = {
  ok: boolean;
  error?: string;
  resolved?: { hostname: string; address: string };
  result?: {
    rows: Record<string, string>[];
    summary: Record<string, string>;
    raw: Record<string, string>[];
  };
};

export type TraceRun = {
  id: number;
  device_id: number;
  device_name: string | null;
  target: string;
  source_ip: string;
  source_interface: string;
  hops: number;
  rows: Record<string, string>[];
  summary: Record<string, string>;
  created_at: string;
};

export type PermissionId =
  | "dashboard"
  | "noc"
  | "sites"
  | "devices"
  | "upstream"
  | "alerts"
  | "incidents"
  | "maintenance"
  | "troubleshoot"
  | "reports"
  | "devices_manage"
  | "noc_board_manage"
  | "settings"
  | "settings_manage"
  | "alerts_manage";

export type Permissions = Record<PermissionId, boolean>;

export type PermissionMatrix = { operator: Permissions; networkadmin: Permissions; viewer: Permissions };

export type MyPermissions = { role: string; permissions: Permissions };

export type DeviceAvailabilityWindow = {
  hours: number;
  availability_pct: number | null;
  samples: number;
  gaps: number;
  collector_gaps: number;
  reboots: number;
  max_gap_seconds: number | null;
  monitored_seconds: number;
};

export type DeviceAvailability = {
  device_id: number;
  generated_at: string;
  windows: Record<"24h" | "7d", DeviceAvailabilityWindow>;
};

export type NotificationSettings = {
  enabled: boolean;
  telegram_enabled: boolean;
  telegram_bot_token: string;
  telegram_bot_token_set: boolean;
  telegram_chat_id: string;
  telegram_site_chats: Record<string, string>;
  email_enabled: boolean;
  smtp_host: string;
  smtp_port: number;
  smtp_username: string;
  smtp_password: string;
  smtp_password_set: boolean;
  smtp_from: string;
  smtp_to: string;
  email_all_users: boolean;
  smtp_tls: boolean;
};

export type NotificationTestResult = {
  channel: string;
  ok: boolean;
  detail: string;
};

export type AppSettings = {
  thresholds: {
    cpu_warning: number;
    cpu_critical: number;
    memory_warning: number;
    memory_critical: number;
    alert_on_interface_down: boolean;
    alert_on_interface_errors: boolean;
    alert_on_fiber_power: boolean;
    fiber_rx_warning_dbm: number;
    fiber_rx_critical_dbm: number;
    offline_after_failures: number;
    alert_on_link_utilization: boolean;
    link_util_warning_pct: number;
    link_util_critical_pct: number;
  };
  notifications: NotificationSettings;
  reports: ReportSettings;
  permissions: PermissionMatrix;
  ai: { provider: string; model: string; enabled: boolean; note: string };
  app: { name: string; version: string; poll_tick_seconds: number };
};

export type UserInfo = {
  username: string;
  full_name: string;
  role: string;
  last_login_at?: string | null;
};

export type UserAccount = {
  id: number;
  username: string;
  full_name: string;
  email: string;
  role: string;
  created_at: string | null;
  last_login_at: string | null;
};

const TOKEN_KEY = "netpilot.token";
const USER_KEY = "netpilot.user";

export class ApiError extends Error {
  status: number;
  detail: string;
  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setSession(token: string, user: UserInfo) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function getStoredUser(): UserInfo | null {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as UserInfo;
  } catch {
    return null;
  }
}

export function isAdmin(): boolean {
  return getStoredUser()?.role === "admin";
}

export function landingPath(): string {
  return getStoredUser()?.role === "admin" ? "/" : "/noc";
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

function extractDetail(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;
  const detail = (payload as { detail?: unknown }).detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item) =>
        typeof item === "object" && item && "msg" in item ? String((item as { msg: unknown }).msg) : String(item)
      )
      .join(", ");
  }
  return fallback;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (options.body && !(options.body instanceof URLSearchParams)) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(`/api${path}`, { ...options, headers });
  if (response.status === 401 && !path.startsWith("/auth/login")) {
    clearSession();
    if (window.location.pathname !== "/login") window.location.href = "/login";
  }
  if (!response.ok) {
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      /* ignore */
    }
    throw new ApiError(response.status, extractDetail(payload, `Request failed (${response.status})`));
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

function json(body: unknown): RequestInit {
  return { method: "POST", body: JSON.stringify(body) };
}

export const api = {
  login: async (username: string, password: string) => {
    const form = new URLSearchParams({ username, password });
    const data = await request<{
      access_token: string;
      expires_in: number;
      username: string;
      full_name: string;
      role: string;
    }>("/auth/login", { method: "POST", body: form });
    setSession(data.access_token, {
      username: data.username,
      full_name: data.full_name,
      role: data.role,
    });
    return data;
  },
  me: () => request<UserInfo>("/auth/me"),

  permissions: () => request<MyPermissions>("/permissions"),

  users: {
    list: () => request<UserAccount[]>("/users"),
    create: (body: { username: string; full_name: string; password: string; role: string; email?: string }) =>
      request<UserAccount>("/users", json(body)),
    update: (id: number, body: { full_name?: string; email?: string; password?: string; role?: string }) =>
      request<UserAccount>(`/users/${id}`, { method: "PUT", body: JSON.stringify(body) }),
    remove: (id: number) => request<void>(`/users/${id}`, { method: "DELETE" }),
  },

  dashboard: () => request<Dashboard>("/dashboard"),

  nocOverview: (hours = 24) => request<NocOverview>(`/noc/overview?hours=${hours}`),

  nocBoard: () => request<NocBoard>("/noc/board"),

  addNocGraph: (graph: Omit<NocGraph, "id">) =>
    request<NocBoard>("/noc/board/graphs", { method: "POST", body: JSON.stringify({ ...graph, id: "" }) }),

  updateNocGraph: (id: string, graph: NocGraph) =>
    request<NocBoard>(`/noc/board/graphs/${id}`, { method: "PUT", body: JSON.stringify(graph) }),

  removeNocGraph: (id: string) =>
    request<NocBoard>(`/noc/board/graphs/${id}`, { method: "DELETE" }),

  moveNocGraph: (id: string, direction: "earlier" | "later") =>
    request<NocBoard>(`/noc/board/graphs/${id}/move`, {
      method: "POST",
      body: JSON.stringify({ direction }),
    }),

  dashboardAppTraffic: () => request<AppTrafficSnapshot>("/dashboard/app-traffic"),

  dashboardTraffic: (params: { start?: string; end?: string; hours?: number } = {}) => {
    const query = new URLSearchParams();
    if (params.start) query.set("start", params.start);
    if (params.end) query.set("end", params.end);
    if (params.hours) query.set("hours", String(params.hours));
    const suffix = query.toString() ? `?${query}` : "";
    return request<FleetTraffic>(`/dashboard/traffic-by-type${suffix}`);
  },

  sites: {
    list: () => request<Site[]>("/sites"),
    create: (body: Partial<Site>) => request<Site>("/sites", json(body)),
    update: (id: number, body: Partial<Site>) =>
      request<Site>(`/sites/${id}`, { method: "PUT", body: JSON.stringify(body) }),
    remove: (id: number) => request<{ ok: boolean }>(`/sites/${id}`, { method: "DELETE" }),
    topology: (id: number) => request<SiteTopology>(`/sites/${id}/topology`),
    discoverTopology: (id: number) =>
      request<SiteTopologyDiscovery>(`/sites/${id}/topology/discover`, { method: "POST" }),
    addTopologyLink: (
      id: number,
      body: { device_id: number; interface: string; peer_device_id: number; peer_interface: string }
    ) => request<SiteTopology>(`/sites/${id}/topology/links`, json(body)),
    removeTopologyLink: (id: number, linkId: number) =>
      request<{ ok: boolean }>(`/sites/${id}/topology/links/${linkId}`, { method: "DELETE" }),
  },

  devices: {
    list: (params?: { site_id?: number; status?: string }) => {
      const query = new URLSearchParams();
      if (params?.site_id) query.set("site_id", String(params.site_id));
      if (params?.status) query.set("status", params.status);
      const suffix = query.toString() ? `?${query}` : "";
      return request<Device[]>(`/devices${suffix}`);
    },
    get: (id: number) => request<Device>(`/devices/${id}`),
    availability: (id: number) => request<DeviceAvailability>(`/devices/${id}/availability`),
    create: (body: Record<string, unknown>) => request<Device>("/devices", json(body)),
    update: (id: number, body: Record<string, unknown>) =>
      request<Device>(`/devices/${id}`, { method: "PUT", body: JSON.stringify(body) }),
    remove: (id: number) => request<{ ok: boolean }>(`/devices/${id}`, { method: "DELETE" }),
    test: (body: Record<string, unknown>) =>
      request<{ ok: boolean; error?: string; identity?: string; version?: string; board_name?: string; latency_ms?: number }>(
        "/devices/test",
        json(body)
      ),
    poll: (id: number) =>
      request<{ result: { ok: boolean; error?: string; duration_ms?: number; interfaces?: number }; device: Device }>(
        `/devices/${id}/poll`,
        { method: "POST" }
      ),
    metrics: (id: number, hours = 6) =>
      request<DeviceMetricPoint[]>(`/devices/${id}/metrics?hours=${hours}`),
    series: (id: number, iface: string, params: { start?: string; end?: string; hours?: number } = {}) => {
      const query = new URLSearchParams({ interface: iface });
      if (params.start) query.set("start", params.start);
      if (params.end) query.set("end", params.end);
      if (params.hours) query.set("hours", String(params.hours));
      return request<TrafficSeries>(`/devices/${id}/interfaces/series?${query}`);
    },
    opticsSeries: (
      id: number,
      iface: string,
      range: OpticsRange = "day",
      params: { start?: string; end?: string } = {}
    ) => {
      const query = new URLSearchParams({ interface: iface, range });
      if (params.start) query.set("start", params.start);
      if (params.end) query.set("end", params.end);
      return request<OpticsPoint[]>(`/devices/${id}/optics/series?${query}`);
    },
    logs: (id: number, severity?: string, limit = 100) => {
      const query = new URLSearchParams({ limit: String(limit) });
      if (severity) query.set("severity", severity);
      return request<LogEntry[]>(`/devices/${id}/logs?${query}`);
    },
    routes: (id: number, refresh = false) =>
      request<RouteTable>(`/devices/${id}/routes${refresh ? "?refresh=true" : ""}`),
    nat: (id: number) => request<DeviceNat>(`/devices/${id}/nat`),
    networkOverview: (siteId?: number) =>
      request<FleetNetworkOverview>(`/devices/network/overview${siteId ? `?site_id=${siteId}` : ""}`),
    upstream: (id: number, refresh = false) =>
      request<UpstreamPayload>(`/devices/${id}/upstream${refresh ? "?refresh=true" : ""}`),
    upstreamDaily: (id: number, start: string, end: string) => {
      const query = new URLSearchParams({ start, end });
      return request<UpstreamDaily>(`/devices/${id}/upstream/daily?${query}`);
    },
    fleetUpstreamDaily: (start: string, end: string, siteId?: number) => {
      const query = new URLSearchParams({ start, end });
      if (siteId) query.set("site_id", String(siteId));
      return request<FleetUpstreamDaily>(`/devices/upstream/daily?${query}`);
    },
    upstreamHistory: (id: number, params: { start?: string; end?: string; hours?: number } = {}) => {
      const query = new URLSearchParams();
      if (params.start) query.set("start", params.start);
      if (params.end) query.set("end", params.end);
      if (params.hours) query.set("hours", String(params.hours));
      return request<UpstreamDaily>(`/devices/${id}/upstream/history?${query}`);
    },
    updateUpstream: (id: number, body: UpstreamConfigInput) =>
      request<UpstreamPayload>(`/devices/${id}/upstream/config`, {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    updateUpstreamLinks: (id: number, links: UpstreamLinkInput[]) =>
      request<UpstreamPayload>(`/devices/${id}/upstream/links`, {
        method: "PUT",
        body: JSON.stringify({ links }),
      }),
    checkUpstream: (id: number, refresh = false) =>
      request<{
        result: {
          ok: boolean;
          skipped?: string;
          interface?: string;
          targets: Array<{
            target: string;
            kind: string;
            label: string;
            status: string;
            sent: number;
            received: number;
            loss_pct: number | null;
            avg_rtt_ms: number | null;
            error: string;
          }>;
          alerts: { created: unknown[]; resolved: unknown[] };
          checked_at?: string;
        };
        upstream: UpstreamPayload;
      }>(`/devices/${id}/upstream/check${refresh ? "?refresh=true" : ""}`, { method: "POST" }),
    upstreamFeedback: (id: number, body: { interface: string; is_upstream: boolean }) =>
      request<{ detection: UpstreamDetection; upstream: UpstreamPayload }>(
        `/devices/${id}/upstream/feedback`,
        json(body)
      ),
    configBackups: (id: number) => request<ConfigBackup[]>(`/devices/${id}/backups`),
    configBackup: (id: number, backupId: number) =>
      request<ConfigBackupDetail>(`/devices/${id}/backups/${backupId}`),
    createConfigBackup: (id: number) =>
      request<{ backup: ConfigBackup; device: Device }>(`/devices/${id}/backups`, { method: "POST" }),
    removeConfigBackup: (id: number, backupId: number) =>
      request<{ ok: boolean }>(`/devices/${id}/backups/${backupId}`, { method: "DELETE" }),
    updateBackupSchedule: (id: number, body: { enabled: boolean; interval_hours: number }) =>
      request<{ device: Device }>(`/devices/${id}/backup-schedule`, {
        method: "PUT",
        body: JSON.stringify(body),
      }),
  },

  alerts: {
    list: (params?: { status?: string; severity?: string; device_id?: number; limit?: number }) => {
      const query = new URLSearchParams();
      if (params?.status) query.set("status", params.status);
      if (params?.severity) query.set("severity", params.severity);
      if (params?.device_id) query.set("device_id", String(params.device_id));
      if (params?.limit) query.set("limit", String(params.limit));
      const suffix = query.toString() ? `?${query}` : "";
      return request<Alert[]>(`/alerts${suffix}`);
    },
    acknowledge: (id: number) => request<Alert>(`/alerts/${id}/acknowledge`, { method: "POST" }),
    resolve: (id: number) => request<Alert>(`/alerts/${id}/resolve`, { method: "POST" }),
  },

  incidents: {
    list: (status?: string) =>
      request<Incident[]>(`/incidents${status ? `?status=${encodeURIComponent(status)}` : ""}`),
    get: (id: number) => request<Incident>(`/incidents/${id}`),
    update: (id: number, status: Incident["status"]) =>
      request<Incident>(`/incidents/${id}`, { method: "PATCH", body: JSON.stringify({ status }) }),
  },

  maintenance: {
    list: () => request<MaintenanceWindow[]>("/maintenance"),
    create: (body: {
      name: string;
      reason: string;
      scope: MaintenanceWindow["scope"];
      device_id?: number | null;
      site_id?: number | null;
      starts_at: string;
      ends_at: string;
    }) => request<MaintenanceWindow>("/maintenance", json(body)),
    endNow: (id: number) =>
      request<MaintenanceWindow>(`/maintenance/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ ends_at: new Date().toISOString() }),
      }),
    remove: (id: number) => request<void>(`/maintenance/${id}`, { method: "DELETE" }),
  },

  reports: {
    daily: (day?: string, days = 1) => {
      const query = new URLSearchParams({ days: String(days) });
      if (day) query.set("day", day);
      return request<DailyReport>(`/reports/daily?${query}`);
    },
    downloadCsv: async (day?: string, days = 1) => {
      const query = new URLSearchParams({ days: String(days) });
      if (day) query.set("day", day);
      const token = getToken();
      const response = await fetch(`/api/reports/daily.csv?${query}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!response.ok) throw new ApiError(response.status, `Download failed (${response.status})`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `netpilot-report-${day ?? "latest"}${days > 1 ? `-${days}d` : ""}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    },
    downloadAlertsCsv: async (day?: string, days = 1) => {
      const query = new URLSearchParams({ days: String(days) });
      if (day) query.set("day", day);
      const token = getToken();
      const response = await fetch(`/api/reports/alerts.csv?${query}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!response.ok) throw new ApiError(response.status, `Download failed (${response.status})`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `netpilot-alerts-${day ?? "latest"}${days > 1 ? `-${days}d` : ""}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    },
  },

  troubleshoot: {
    analyze: (body: { question: string; scope_type: string; site_id?: number | null; device_id?: number | null }) =>
      request<Diagnosis>("/troubleshoot/analyze", json(body)),
    history: () => request<DiagnosisHistoryItem[]>("/troubleshoot/history?limit=15"),
  },

  automation: {
    actions: () => request<ActionType[]>("/automation/actions"),
    proposals: (params?: { status?: string; device_id?: number; limit?: number }) => {
      const query = new URLSearchParams();
      if (params?.status) query.set("status", params.status);
      if (params?.device_id) query.set("device_id", String(params.device_id));
      if (params?.limit) query.set("limit", String(params.limit));
      const suffix = query.toString() ? `?${query}` : "";
      return request<Proposal[]>(`/automation/proposals${suffix}`);
    },
    create: (body: { device_id: number; action_type: string; params: Record<string, unknown> }) =>
      request<Proposal>("/automation/proposals", json(body)),
    createScript: (body: { device_id: number; source: string; template_id?: number | null }) =>
      request<Proposal>("/automation/scripts", json(body)),
    templates: () => request<AutomationTemplate[]>("/automation/templates"),
    createTemplate: (body: { name: string; description: string; body: string }) =>
      request<AutomationTemplate>("/automation/templates", json(body)),
    updateTemplate: (id: number, body: { name?: string; description?: string; body?: string }) =>
      request<AutomationTemplate>(`/automation/templates/${id}`, {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    removeTemplate: (id: number) => request<{ ok: boolean }>(`/automation/templates/${id}`, { method: "DELETE" }),
    renderTemplate: (id: number, variables: Record<string, string>) =>
      request<{ script: string; commands: string[]; variables: string[] }>(
        `/automation/templates/${id}/render`,
        json({ variables })
      ),
    proposeTemplate: (id: number, body: { device_id: number; variables: Record<string, string> }) =>
      request<Proposal>(`/automation/templates/${id}/propose`, json(body)),
    subnetPlans: () => request<SubnetPlan[]>("/automation/subnet-plans"),
    saveSubnetPlan: (body: { device_id: number; name?: string }) =>
      request<SubnetPlan>("/automation/subnet-plans", json(body)),
    removeSubnetPlan: (id: number) =>
      request<{ ok: boolean }>(`/automation/subnet-plans/${id}`, { method: "DELETE" }),
    approve: (id: number) => request<Proposal>(`/automation/proposals/${id}/approve`, { method: "POST" }),
    reject: (id: number) => request<Proposal>(`/automation/proposals/${id}/reject`, { method: "POST" }),
    apply: (id: number) => request<Proposal>(`/automation/proposals/${id}/apply`, { method: "POST" }),
    ping: (body: { device_id: number; address: string; count: number; source_ip?: string; source_interface?: string }) =>
      request<DiagnosticResult>("/automation/diagnostics/ping", json(body)),
    traceroute: (body: { device_id: number; address: string; source_ip?: string; source_interface?: string }) =>
      request<DiagnosticResult>("/automation/diagnostics/traceroute", json(body)),
    traceroutes: (params?: { device_id?: number; limit?: number }) => {
      const query = new URLSearchParams();
      if (params?.device_id) query.set("device_id", String(params.device_id));
      if (params?.limit) query.set("limit", String(params.limit));
      const suffix = query.toString() ? `?${query}` : "";
      return request<TraceRun[]>(`/automation/diagnostics/traceroutes${suffix}`);
    },
  },

  settings: {
    get: () => request<AppSettings>("/settings"),
    updateThresholds: (body: AppSettings["thresholds"]) =>
      request<{ thresholds: AppSettings["thresholds"] }>("/settings/thresholds", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    updateNotifications: (body: NotificationSettings) =>
      request<{ notifications: NotificationSettings }>("/settings/notifications", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    updateReports: (body: ReportSettings) =>
      request<{ reports: ReportSettings }>("/settings/reports", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    updatePermissions: (body: PermissionMatrix) =>
      request<{ permissions: PermissionMatrix }>("/settings/permissions", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    testNotifications: () =>
      request<{ ok: boolean; results: NotificationTestResult[] }>("/settings/notifications/test", {
        method: "POST",
      }),
    telegramChats: () =>
      request<{ chats: { id: string; title: string; type: string }[] }>(
        "/settings/notifications/telegram/chats"
      ),
  },
};
