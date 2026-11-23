import { Fragment, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowLeft,
  ChartLine,
  Cpu,
  HardDrive,
  LayoutDashboard,
  Pencil,
  PlugZap,
  RefreshCw,
  Router,
  Search,
  Terminal,
  Thermometer,
  Trash2,
} from "lucide-react";
import { api, ApiError, isAdmin, type InterfaceInfo, type RouterRoute } from "../lib/api";
import { usePermissions } from "../lib/permissions";
import { formatAddress, formatAgo, formatBytes, formatBps, formatDateTime, formatUptime } from "../lib/format";
import DeviceFormModal from "../components/DeviceFormModal";
import ChangeFormModal from "../components/ChangeFormModal";
import { DiagnosticsPanel } from "../components/DiagnosticsPanel";
import { DeviceBackupsPanel } from "../components/DeviceBackupsPanel";
import { AlertTable } from "../components/AlertTable";
import { ProposalTable } from "../components/ProposalTable";
import { NetworkSummaryCards } from "../components/NetworkSummaryCards";
import { RouterNetworkSummary } from "../components/NocNetworkSummary";
import { NatRulesTable } from "../components/NatRulesTable";
import { InterfaceTrafficList, InterfaceTrafficModal } from "../components/InterfaceTrafficSection";
import { UpstreamPanel } from "../components/UpstreamPanel";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorMessage,
  Field,
  Gauge,
  InfoMessage,
  Input,
  LinkButton,
  LoadingBlock,
  Modal,
  ProgressBar,
  Select,
  StatusBadge,
  Tabs,
  type Tone,
} from "../components/ui";

function interfaceBadge(iface: InterfaceInfo) {
  if (iface.disabled) return <Badge tone="muted">disabled</Badge>;
  if (iface.running) return <Badge tone="success" dot>up</Badge>;
  return <Badge tone="danger" dot>down</Badge>;
}

function formatDbm(value: number | null | undefined) {
  return value == null ? "—" : `${value.toFixed(2)} dBm`;
}

function rxPowerClass(value: number | null, warn: number, crit: number) {
  if (value == null) return "text-slate-500";
  if (value <= crit) return "text-rose-300";
  if (value <= warn) return "text-amber-300";
  return "text-slate-300";
}

function formatAvailability(value: number | null) {
  return value == null ? "—" : `${value.toFixed(2)}%`;
}

function availabilityClass(value: number | null) {
  if (value == null) return "font-mono text-slate-400";
  if (value >= 99.5) return "font-mono text-emerald-300";
  if (value >= 98) return "font-mono text-amber-300";
  return "font-mono text-rose-300";
}

type IfaceCategory = "fiber" | "rj45" | "pppoe" | "vlan" | "bond" | "other";

const IFACE_CATEGORY_LABELS: Record<IfaceCategory, string> = {
  fiber: "Fiber",
  rj45: "RJ45",
  pppoe: "PPPoE",
  vlan: "VLAN",
  bond: "Bonding",
  other: "Other / VPN",
};
const IFACE_CATEGORY_ORDER: IfaceCategory[] = ["fiber", "rj45", "pppoe", "vlan", "bond", "other"];

function ifaceCategory(iface: InterfaceInfo): IfaceCategory {
  const type = (iface.type || "").toLowerCase();
  const name = (iface.name || "").toLowerCase();
  if (type.includes("sfp") || name.startsWith("sfp") || iface.sfp_present) return "fiber";
  if (type.includes("pppoe") || name.startsWith("pppoe")) return "pppoe";
  if (type === "ether" || name.startsWith("ether")) return "rj45";
  if (type.includes("vlan") || name.startsWith("vlan")) return "vlan";
  if (type.includes("bond") || name.startsWith("bond")) return "bond";
  return "other";
}

type RouteFilter = "all" | "active" | "static" | "connect" | "ospf" | "bgp" | "dynamic" | "disabled";

const ROUTE_FILTER_LABELS: Record<RouteFilter, string> = {
  all: "All",
  active: "Active",
  static: "Static",
  connect: "Connected",
  ospf: "OSPF",
  bgp: "BGP",
  dynamic: "Other dynamic",
  disabled: "Disabled",
};

function routeProtocol(route: RouterRoute): string {
  if (route.protocol) return route.protocol;
  if (route.connect) return "connected";
  if (route.static) return "static";
  if (route.dynamic) return "dynamic";
  return "";
}

const ROUTE_PROTOCOL_LABELS: Record<string, string> = {
  connected: "Connected",
  static: "Static",
  ospf: "OSPF",
  bgp: "BGP",
  rip: "RIP",
  isis: "IS-IS",
  dhcp: "DHCP",
  vpn: "VPN",
  modem: "Modem",
  slaac: "SLAAC",
  evpn: "EVPN",
  dynamic: "Dynamic",
};

const ROUTE_PROTOCOL_TONES: Record<string, Tone> = {
  connected: "muted",
  static: "info",
  ospf: "warning",
  bgp: "accent",
  rip: "muted",
  isis: "muted",
  dhcp: "muted",
  vpn: "muted",
  dynamic: "muted",
};

function isOtherDynamicRoute(route: RouterRoute, protocol: string) {
  return route.dynamic && !route.connect && !route.static && protocol !== "ospf" && protocol !== "bgp";
}

function RouteProtocolBadge({ route }: { route: RouterRoute }) {
  const protocol = routeProtocol(route);
  if (!protocol) return <span className="text-xs text-slate-600">—</span>;
  return (
    <Badge tone={ROUTE_PROTOCOL_TONES[protocol] ?? "muted"}>
      {ROUTE_PROTOCOL_LABELS[protocol] ?? protocol}
    </Badge>
  );
}

export default function DeviceDetailPage() {
  const params = useParams();
  const id = Number(params.id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { permissions } = usePermissions();
  const canEdit = isAdmin();
  const canManageDevice = permissions.devices_manage;

  const [tab, setTab] = useState("overview");
  const [ifaceFilter, setIfaceFilter] = useState<"all" | IfaceCategory>("all");
  const [graphInterfaceName, setGraphInterfaceName] = useState<string | null>(null);
  const [routeFilter, setRouteFilter] = useState<RouteFilter>("all");
  const [routeSearch, setRouteSearch] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [changeOpen, setChangeOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [pollMessage, setPollMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const deviceQuery = useQuery({
    queryKey: ["device", id],
    queryFn: () => api.devices.get(id),
    enabled: Number.isFinite(id) && id > 0,
    refetchInterval: 10000,
  });
  const device = deviceQuery.data;

  const availabilityQuery = useQuery({
    queryKey: ["device-availability", id],
    queryFn: () => api.devices.availability(id),
    enabled: !!device,
    refetchInterval: 60000,
  });
  const availability24h = availabilityQuery.data?.windows["24h"]?.availability_pct ?? null;
  const availability7d = availabilityQuery.data?.windows["7d"]?.availability_pct ?? null;

  const alertsQuery = useQuery({
    queryKey: ["device-alerts", id],
    queryFn: () => api.alerts.list({ device_id: id, limit: 100 }),
    enabled: !!device,
    refetchInterval: 20000,
  });
  const logsQuery = useQuery({
    queryKey: ["device-logs", id],
    queryFn: () => api.devices.logs(id, undefined, 200),
    enabled: !!device,
    refetchInterval: 30000,
  });
  const natQuery = useQuery({
    queryKey: ["device-nat", id],
    queryFn: () => api.devices.nat(id),
    enabled: !!device,
    refetchInterval: 60000,
  });
  const proposalsQuery = useQuery({
    queryKey: ["proposals", { device: id }],
    queryFn: () => api.automation.proposals({ device_id: id }),
    enabled: !!device,
  });
  const sitesQuery = useQuery({ queryKey: ["sites"], queryFn: api.sites.list });
  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: api.settings.get });
  const fiberWarn = settingsQuery.data?.thresholds.fiber_rx_warning_dbm ?? -20;
  const fiberCrit = settingsQuery.data?.thresholds.fiber_rx_critical_dbm ?? -27;

  const interfaces = device?.interfaces ?? [];
  const graphInterface = graphInterfaceName
    ? (interfaces.find((item) => item.name === graphInterfaceName) ?? null)
    : null;
  const runningCount = interfaces.filter((iface) => iface.running && !iface.disabled).length;
  const fiberInterfaces = interfaces.filter((iface) => iface.sfp_present);
  const groupedInterfaces = useMemo(() => {
    const groups: Record<IfaceCategory, InterfaceInfo[]> = {
      fiber: [],
      rj45: [],
      pppoe: [],
      vlan: [],
      bond: [],
      other: [],
    };
    for (const iface of interfaces) {
      groups[ifaceCategory(iface)].push(iface);
    }
    return groups;
  }, [interfaces]);

  const routesQuery = useQuery({
    queryKey: ["device-routes", id],
    queryFn: () => api.devices.routes(id),
    enabled: !!device && tab === "routing",
    staleTime: 60000,
  });
  const routeRefreshMutation = useMutation({
    mutationFn: () => api.devices.routes(id, true),
    onSuccess: (data) => queryClient.setQueryData(["device-routes", id], data),
  });
  const resetRouteRefresh = routeRefreshMutation.reset;
  useEffect(() => {
    resetRouteRefresh();
    setRouteSearch("");
  }, [id, resetRouteRefresh]);
  const routeLoadError = routesQuery.error ?? routeRefreshMutation.error;
  const routes = routesQuery.data?.routes ?? [];
  const routeProtocols = routes.map((route) => routeProtocol(route));
  const routeFilterCounts: Record<RouteFilter, number> = {
    all: routes.length,
    active: routes.filter((route) => route.active).length,
    static: routes.filter((route) => route.static).length,
    connect: routes.filter((route) => route.connect).length,
    ospf: routeProtocols.filter((protocol) => protocol === "ospf").length,
    bgp: routeProtocols.filter((protocol) => protocol === "bgp").length,
    dynamic: routes.filter((route, index) => isOtherDynamicRoute(route, routeProtocols[index])).length,
    disabled: routes.filter((route) => route.disabled).length,
  };
  const routeSearchTerm = routeSearch.trim().toLowerCase();
  const visibleRoutes = routes.filter((route, index) => {
    const protocol = routeProtocols[index];
    const searchable = [
      route.dst_address,
      route.gateway,
      route.pref_src,
      route.routing_table,
      route.comment,
      protocol,
      ROUTE_PROTOCOL_LABELS[protocol] ?? "",
      route.active ? "active" : "inactive",
      route.disabled ? "disabled" : "",
      route.static ? "static" : "",
      route.connect ? "connected" : "",
    ]
      .join(" ")
      .toLowerCase();
    if (routeSearchTerm && !searchable.includes(routeSearchTerm)) return false;
    if (routeFilter === "all") return true;
    if (routeFilter === "active") return route.active;
    if (routeFilter === "static") return route.static;
    if (routeFilter === "connect") return route.connect;
    if (routeFilter === "ospf") return protocol === "ospf";
    if (routeFilter === "bgp") return protocol === "bgp";
    if (routeFilter === "dynamic") return isOtherDynamicRoute(route, protocol);
    return route.disabled;
  });

  const pollMutation = useMutation({
    mutationFn: () => api.devices.poll(id),
    onSuccess: (response) => {
      setActionError(null);
      setPollMessage(
        response.result.ok
          ? `Polled in ${response.result.duration_ms ?? 0}ms · ${response.result.interfaces ?? 0} interfaces`
          : `Poll failed: ${response.result.error}`
      );
      queryClient.invalidateQueries({ queryKey: ["device", id] });
      queryClient.invalidateQueries({ queryKey: ["device-metrics", id] });
      queryClient.invalidateQueries({ queryKey: ["device-logs", id] });
      queryClient.invalidateQueries({ queryKey: ["device-alerts", id] });
      queryClient.invalidateQueries({ queryKey: ["alerts"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) =>
      setActionError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Poll failed"),
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.devices.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["devices"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      navigate("/devices");
    },
    onError: (err) =>
      setActionError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Delete failed"),
  });

  if (deviceQuery.isLoading) return <LoadingBlock label="Loading device…" />;
  if (deviceQuery.isError || !device) {
    return (
      <div className="space-y-4">
        <Link to="/devices" className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to devices
        </Link>
        <ErrorMessage
          message={deviceQuery.error instanceof Error ? deviceQuery.error.message : "Device not found"}
        />
      </div>
    );
  }

  const tabs = [
    { id: "overview", label: "Overview" },
    { id: "interfaces", label: `Interfaces (${interfaces.length})` },
    { id: "routing", label: routesQuery.data ? `Routing (${routesQuery.data.count})` : "Routing" },
    { id: "nat", label: `NAT (${natQuery.data?.rules.length ?? 0})` },
    { id: "backups", label: "Backups" },
    { id: "logs", label: `Logs (${logsQuery.data?.length ?? 0})` },
    { id: "alerts", label: `Alerts (${alertsQuery.data?.length ?? 0})` },
    { id: "changes", label: "Changes" },
  ];

  const logEntries = logsQuery.data ?? [];
  const openAlerts = (alertsQuery.data ?? []).filter((alert) => alert.status !== "resolved");
  const downInterfaces = interfaces.filter((iface) => !iface.running && !iface.disabled).length;
  const routeSummary = device.route_summary;
  const natSummary = natQuery.data?.summary;

  return (
    <div className="space-y-6">
      <Link to="/devices" className="inline-flex items-center gap-1 text-xs text-slate-500 transition hover:text-slate-300">
        <ArrowLeft className="h-3.5 w-3.5" /> Devices
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="flex h-11 w-11 items-center justify-center rounded-md border border-line bg-panel2 text-slate-400">
            <Router className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold text-slate-100">{device.name}</h1>
              <StatusBadge status={device.status} />
              <Badge tone={device.protocol === "rest" ? "info" : "accent"}>
                {device.protocol === "rest" ? "REST API" : "RouterOS API"}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {device.identity || "unnamed router"} · {device.model || "unknown model"} · RouterOS{" "}
              {device.routeros_version || "—"} · {device.site_name ?? "no site"}
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-slate-600">
              {formatAddress(device.host, device.port, device.protocol)} · polled {formatAgo(device.last_polled_at)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <LinkButton to={`/devices/${device.id}/dashboard`} variant="secondary">
            <LayoutDashboard className="h-4 w-4" /> Dashboard
          </LinkButton>
          {canEdit ? (
            <Button variant="ghost" onClick={() => pollMutation.mutate()} loading={pollMutation.isPending}>
              <RefreshCw className="h-4 w-4" /> Poll now
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => setDiagOpen(true)}>
            <Terminal className="h-4 w-4" /> Diagnostics
          </Button>
          <LinkButton to={`/troubleshoot?device=${device.id}`} variant="secondary">
            <Search className="h-4 w-4 text-slate-500" /> Diagnose
          </LinkButton>
          {canManageDevice ? (
            <Button variant="secondary" onClick={() => setEditOpen(true)}>
              <Pencil className="h-4 w-4" /> Edit
            </Button>
          ) : null}
          {canEdit ? (
            <Button variant="danger" onClick={() => setDeleteOpen(true)}>
              <Trash2 className="h-4 w-4" />
            </Button>
          ) : null}
        </div>
      </div>

      {pollMessage ? (
        <InfoMessage
          message={
            <span className="flex items-center justify-between gap-3">
              <span>{pollMessage}</span>
              <button className="text-[11px] text-accent hover:underline" onClick={() => setPollMessage(null)}>
                dismiss
              </button>
            </span>
          }
        />
      ) : null}
      {actionError ? <ErrorMessage message={actionError} /> : null}
      {device.last_error ? <ErrorMessage message={device.last_error} /> : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">CPU load</p>
            <Cpu className="h-4 w-4 text-slate-600" />
          </div>
          <div className="mt-2 flex justify-center">
            <Gauge value={device.cpu_load} label="processor" size={120} />
          </div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">Memory</p>
            <HardDrive className="h-4 w-4 text-slate-600" />
          </div>
          <div className="mt-2 flex justify-center">
            <Gauge value={device.memory_used_pct} label="used" size={120} />
          </div>
          <p className="mt-1 text-center text-[11px] text-slate-500">
            {formatBytes(device.total_memory ? device.total_memory - (device.free_memory ?? 0) : null)} used of{" "}
            {formatBytes(device.total_memory)}
          </p>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">Availability</p>
            <Activity className="h-4 w-4 text-slate-600" />
          </div>
          <div className="mt-3 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Uptime</span>
              <span className="font-mono text-slate-200">{formatUptime(device.uptime_seconds)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Last seen</span>
              <span className="text-slate-300">{formatAgo(device.last_seen_at)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Poll latency</span>
              <span className="font-mono text-slate-300">
                {device.last_poll_duration_ms != null ? `${device.last_poll_duration_ms} ms` : "—"}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Interval</span>
              <span className="font-mono text-slate-300">{device.poll_interval_seconds}s</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Availability 24h</span>
              <span className={availabilityClass(availability24h)}>
                {formatAvailability(availability24h)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Availability 7d</span>
              <span className={availabilityClass(availability7d)}>
                {formatAvailability(availability7d)}
              </span>
            </div>
          </div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">Interfaces</p>
            <Thermometer className="h-4 w-4 text-slate-600" />
          </div>
          <div className="mt-3 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Running</span>
              <span className="font-mono text-emerald-300">
                {runningCount}/{interfaces.length}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Temperature</span>
              <span className="font-mono text-slate-300">
                {device.temperature != null ? `${device.temperature.toFixed(0)} °C` : "—"}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Open alerts</span>
              <span className="font-mono text-slate-300">{alertsQuery.data?.filter((a) => a.status !== "resolved").length ?? 0}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Failures</span>
              <span className="font-mono text-slate-300">{device.consecutive_failures}</span>
            </div>
          </div>
        </Card>
      </div>

      <Tabs
        tabs={tabs}
        active={tab}
        onChange={(next) => {
          if (next === "logs") {
            navigate(`/devices/${id}/logs`);
            return;
          }
          setTab(next);
        }}
      />

      {tab === "overview" ? (
        <div className="space-y-4">
          <NetworkSummaryCards
            nat={natSummary}
            routing={
              routeSummary
                ? {
                    total: routeSummary.total ?? 0,
                    active: routeSummary.active ?? 0,
                    protocols: routeSummary.protocols,
                  }
                : null
            }
            interfaces={{
              total: interfaces.length,
              up: runningCount,
              down: downInterfaces,
              fiber: fiberInterfaces.length,
            }}
            logs={{
              total: logEntries.length,
              warning: logEntries.filter((entry) => entry.severity === "warning").length,
              error: logEntries.filter((entry) => entry.severity === "error").length,
              window: "recent",
            }}
            alerts={{
              open: openAlerts.length,
              critical: openAlerts.filter((alert) => alert.severity === "critical").length,
              acknowledged: openAlerts.filter((alert) => alert.status === "acknowledged").length,
            }}
          />
          <RouterNetworkSummary deviceId={device.id} />
          <UpstreamPanel deviceId={device.id} interfaces={interfaces} />
          <Card>
            <CardHeader
              title="Interface traffic"
              subtitle="Search any interface and open its current/average/min/max traffic graph."
            />
            <InterfaceTrafficList
              className="px-5 pb-5 pt-3"
              deviceId={device.id}
              interfaces={interfaces}
              title="Interfaces"
              subtitle={`${interfaces.length} interface(s) · open the average/min/max graph for any link.`}
            />
          </Card>
        </div>
      ) : null}

      {tab === "interfaces" ? (
        <Card>
          <CardHeader
            title="Interfaces"
            subtitle="Live counters from the router, grouped by port type"
            actions={
              <div className="flex flex-wrap items-center gap-1 rounded-md border border-line/70 bg-panel2/50 p-1">
                {(["all", ...IFACE_CATEGORY_ORDER] as const).map((key) => {
                  const count = key === "all" ? interfaces.length : groupedInterfaces[key].length;
                  const label = key === "all" ? "All" : IFACE_CATEGORY_LABELS[key];
                  return (
                    <button
                      key={key}
                      onClick={() => {
                        setIfaceFilter(key);
                        setGraphInterfaceName(null);
                      }}
                      className={`rounded-lg px-2.5 py-1 text-[11px] transition ${
                        ifaceFilter === key ? "bg-white/[0.08] text-white" : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {label} <span className="font-mono text-[10px] text-slate-500">{count}</span>
                    </button>
                  );
                })}
              </div>
            }
          />
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Interface</th>
                  <th>Type</th>
                  <th>State</th>
                  <th>Optics</th>
                  <th>Rx</th>
                  <th>Tx</th>
                  <th>Errors / drops</th>
                  <th>Comment</th>
                  <th className="text-right">Traffic</th>
                </tr>
              </thead>
              <tbody>
                {IFACE_CATEGORY_ORDER.filter((category) => ifaceFilter === "all" || ifaceFilter === category).map(
                  (category) => {
                    const items = groupedInterfaces[category];
                    if (!items.length) return null;
                    return (
                      <Fragment key={category}>
                        <tr className="bg-panel2/40">
                          <td
                            colSpan={9}
                            className="px-5 py-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500"
                          >
                            {IFACE_CATEGORY_LABELS[category]} · {items.length}
                          </td>
                        </tr>
                        {items.map((iface) => (
                          <tr key={iface.id}>
                            <td>
                              <p className="font-medium text-slate-200">{iface.name}</p>
                              <p className="font-mono text-[10px] text-slate-600">{iface.mac_address || "no mac"}</p>
                              {iface.sfp_part_number ? (
                                <p className="font-mono text-[10px] text-slate-600">
                                  {iface.sfp_part_number}
                                  {iface.sfp_wavelength ? ` · ${iface.sfp_wavelength}` : ""}
                                </p>
                              ) : null}
                            </td>
                            <td className="text-xs text-slate-400">
                              <p>{iface.type || "—"}</p>
                              {iface.speed_bps ? (
                                <p className="font-mono text-[10px] text-slate-600">{formatBps(iface.speed_bps)}</p>
                              ) : null}
                            </td>
                            <td>{interfaceBadge(iface)}</td>
                            <td>
                              {iface.sfp_present ? (
                                <div className="space-y-0.5">
                                  <p
                                    className={`whitespace-nowrap font-mono text-xs ${rxPowerClass(iface.sfp_rx_power, fiberWarn, fiberCrit)}`}
                                  >
                                    Rx {formatDbm(iface.sfp_rx_power)}
                                  </p>
                                  <p className="whitespace-nowrap font-mono text-[10px] text-slate-500">
                                    Tx {formatDbm(iface.sfp_tx_power)}
                                  </p>
                                </div>
                              ) : (
                                <span className="text-xs text-slate-600">—</span>
                              )}
                            </td>
                            <td className="font-mono text-xs text-accent">{formatBps(iface.rx_bps)}</td>
                            <td className="font-mono text-xs text-slate-500">{formatBps(iface.tx_bps)}</td>
                            <td>
                              <span
                                className={
                                  iface.rx_errors + iface.tx_errors + iface.rx_drops + iface.tx_drops > 0
                                    ? "font-mono text-xs text-amber-300"
                                    : "font-mono text-xs text-slate-500"
                                }
                              >
                                {iface.rx_errors + iface.tx_errors} / {iface.rx_drops + iface.tx_drops}
                              </span>
                            </td>
                            <td className="max-w-[220px] truncate text-xs text-slate-400">{iface.comment || "—"}</td>
                            <td className="text-right">
                              <Button variant="ghost" size="sm" onClick={() => setGraphInterfaceName(iface.name)}>
                                <ChartLine className="h-3.5 w-3.5" />
                                Graph
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </Fragment>
                    );
                  }
                )}
                {(ifaceFilter === "all" ? interfaces.length : groupedInterfaces[ifaceFilter].length) === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-xs text-slate-500">
                      No interfaces collected yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {tab === "routing" ? (
        <Card>
          <CardHeader
            title="Routing table"
            subtitle={`Live /ip/route read from ${device.name}${
              routesQuery.data
                ? ` · ${routesQuery.data.cached ? "cached, " : ""}fetched ${formatAgo(routesQuery.data.fetched_at)}`
                : ""
            }`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <Input
                    className="w-52 py-1.5 pl-8 text-xs"
                    placeholder="Search routes…"
                    aria-label="Search routing table"
                    value={routeSearch}
                    onChange={(event) => setRouteSearch(event.target.value)}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1 rounded-md border border-line/70 bg-panel2/50 p-1">
                  {(Object.keys(ROUTE_FILTER_LABELS) as RouteFilter[]).map((key) => (
                    <button
                      key={key}
                      onClick={() => setRouteFilter(key)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] transition ${
                        routeFilter === key ? "bg-white/[0.08] text-white" : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {ROUTE_FILTER_LABELS[key]}{" "}
                      <span className="font-mono text-[10px] text-slate-500">{routeFilterCounts[key]}</span>
                    </button>
                  ))}
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => routeRefreshMutation.mutate()}
                  loading={routeRefreshMutation.isPending || routesQuery.isFetching}
                  disabled={routeRefreshMutation.isPending}
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Refresh
                </Button>
              </div>
            }
          />
          {routeLoadError ? (
            <div className="px-5 pb-4">
              <ErrorMessage
                message={routeLoadError instanceof Error ? routeLoadError.message : "Could not read routing table"}
              />
            </div>
          ) : null}
          {routesQuery.isLoading ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500">Reading routing table from the router…</div>
          ) : null}
          {routesQuery.data ? (
            <>
              {routesQuery.data.truncated ? (
                <div className="px-5 pb-3">
                  <InfoMessage
                    message={`Showing the first ${routesQuery.data.count} of ${routesQuery.data.total} routes. Use RouterOS filters or CLI for the full table.`}
                  />
                </div>
              ) : null}
              <div className="overflow-x-auto">
                <table className="table-base">
                  <thead>
                    <tr>
                      <th>Destination</th>
                      <th>Gateway</th>
                      <th>Distance</th>
                      <th>Protocol</th>
                      <th>Flags</th>
                      <th>Pref. source</th>
                      <th>Table</th>
                      <th>Comment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRoutes.map((route, index) => (
                      <tr key={`${route.dst_address}-${route.gateway}-${index}`}>
                        <td className="whitespace-nowrap font-mono text-xs text-slate-200">{route.dst_address}</td>
                        <td className="font-mono text-xs text-slate-300">{route.gateway || "—"}</td>
                        <td className="font-mono text-xs text-slate-400">{route.distance ?? "—"}</td>
                        <td>
                          <RouteProtocolBadge route={route} />
                        </td>
                        <td>
                          <div className="flex flex-wrap gap-1">
                            {route.active ? (
                              <Badge tone="success" dot>
                                active
                              </Badge>
                            ) : (
                              <Badge tone="warning">inactive</Badge>
                            )}
                            {route.disabled ? <Badge tone="danger">disabled</Badge> : null}
                          </div>
                        </td>
                        <td className="font-mono text-xs text-slate-400">{route.pref_src || "—"}</td>
                        <td className="font-mono text-xs text-slate-400">{route.routing_table || "main"}</td>
                        <td className="max-w-[240px] truncate text-xs text-slate-400">{route.comment || "—"}</td>
                      </tr>
                    ))}
                    {!visibleRoutes.length ? (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-xs text-slate-500">
                          {routes.length
                            ? routeSearchTerm
                              ? "No routes match your search."
                              : "No routes in this filter."
                            : "The router returned an empty routing table."}
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </Card>
      ) : null}

      {tab === "nat" ? (
        <Card>
          <CardHeader
            title="NAT rules"
            subtitle={
              natQuery.data
                ? `${natQuery.data.summary.total} rule(s) · ${natQuery.data.summary.enabled} enabled · ${natQuery.data.summary.disabled} disabled · synced ${formatAgo(natQuery.data.synced_at)}`
                : "Firewall NAT rules collected from the router"
            }
            actions={
              natQuery.data ? (
                <span className="text-[10px] text-slate-500">
                  {formatBytes(natQuery.data.summary.bytes)} · {natQuery.data.summary.packets.toLocaleString()} packets
                </span>
              ) : null
            }
          />
          {natQuery.isLoading ? (
            <p className="px-5 py-8 text-center text-xs text-slate-500">Loading NAT rules…</p>
          ) : natQuery.isError ? (
            <div className="px-5 py-4">
              <ErrorMessage
                message={natQuery.error instanceof Error ? natQuery.error.message : "Unable to load NAT rules"}
              />
            </div>
          ) : (
            <NatRulesTable rules={natQuery.data?.rules ?? []} />
          )}
        </Card>
      ) : null}

      {tab === "backups" ? <DeviceBackupsPanel device={device} /> : null}

      {tab === "alerts" ? (
        <Card>
          <CardHeader title="Alerts for this device" subtitle="Open, acknowledged and resolved" />
          <AlertTable
            alerts={alertsQuery.data ?? []}
            showDevice={false}
            emptyTitle="No alerts for this device"
            emptyDescription="Threshold breaches and reachability failures will appear here."
          />
        </Card>
      ) : null}

      {tab === "changes" ? (
        <Card>
          <CardHeader
            title="Change proposals"
            subtitle="Approval-gated RouterOS configuration changes"
            actions={
              <Button size="sm" onClick={() => setChangeOpen(true)}>
                <PlugZap className="h-3.5 w-3.5" /> New change
              </Button>
            }
          />
          <ProposalTable
            proposals={proposalsQuery.data ?? []}
            showDevice={false}
            onCreate={() => setChangeOpen(true)}
          />
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
        <span>Auto-refresh every 10s · raw metrics kept 7 days · traffic rollups and fiber power kept 400 days</span>
        <span>
          Device ID {device.id} · created {formatDateTime(device.created_at)}
        </span>
      </div>

      <InterfaceTrafficModal
        deviceId={device.id}
        iface={graphInterface}
        onClose={() => setGraphInterfaceName(null)}
      />

      <DeviceFormModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        sites={sitesQuery.data ?? []}
        device={device}
        onSaved={() => {
          queryClient.invalidateQueries({ queryKey: ["device", id] });
          queryClient.invalidateQueries({ queryKey: ["devices"] });
        }}
      />

      <Modal
        open={diagOpen}
        onClose={() => setDiagOpen(false)}
        title="Diagnostics"
        description={`Run tools on ${device.name} via RouterOS.`}
        wide
      >
        <DiagnosticsPanel devices={[device]} fixedDeviceId={device.id} />
      </Modal>

      <ChangeFormModal
        open={changeOpen}
        onClose={() => setChangeOpen(false)}
        devices={[device]}
        fixedDeviceId={device.id}
        onCreated={() => queryClient.invalidateQueries({ queryKey: ["proposals"] })}
      />

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={`Delete ${device.name}?`}
        description="This removes the device, its metric history, logs, alerts and change proposals. This cannot be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" loading={deleteMutation.isPending} onClick={() => deleteMutation.mutate()}>
              <Trash2 className="h-4 w-4" /> Delete device
            </Button>
          </>
        }
      >
        <p className="text-xs text-slate-400">
          The router itself is not modified. Only NetPilot's stored data for this device is removed.
        </p>
      </Modal>
    </div>
  );
}
