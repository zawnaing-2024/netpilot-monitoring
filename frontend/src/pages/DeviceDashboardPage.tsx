import { useMemo } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Cable,
  Cpu,
  HardDrive,
  History,
  LayoutDashboard,
  PlugZap,
  RefreshCw,
  Route,
  Router,
  ShieldCheck,
  Thermometer,
} from "lucide-react";
import { api } from "../lib/api";
import { formatAddress, formatAgo, formatBytes, formatUptime } from "../lib/format";
import { ChartLegend, ResourceChart } from "../components/charts";
import { InterfaceTrafficSection } from "../components/InterfaceTrafficSection";
import { SavedTraceList } from "../components/SavedTraceList";
import { UpstreamDailySection } from "../components/UpstreamDailySection";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorMessage,
  Gauge,
  LinkButton,
  LoadingBlock,
  SeverityBadge,
  StatusBadge,
} from "../components/ui";

const STATE_LABEL: Record<string, string> = {
  ok: "Healthy",
  warning: "Degraded",
  critical: "Critical",
  error: "Probe error",
  unknown: "Waiting for probe",
  disabled: "Monitoring off",
  unconfigured: "Not configured",
};

function stateTone(state: string): "success" | "warning" | "danger" | "muted" | "info" {
  if (state === "ok") return "success";
  if (state === "warning") return "warning";
  if (state === "critical" || state === "error") return "danger";
  if (state === "disabled" || state === "unconfigured") return "muted";
  return "info";
}

export default function DeviceDashboardPage() {
  const params = useParams();
  const id = Number(params.id);
  const queryClient = useQueryClient();
  const validId = Number.isFinite(id) && id > 0;

  const deviceQuery = useQuery({
    queryKey: ["device", id],
    queryFn: () => api.devices.get(id),
    enabled: validId,
    refetchInterval: 10000,
  });
  const device = deviceQuery.data;

  const metricsQuery = useQuery({
    queryKey: ["device-metrics", id],
    queryFn: () => api.devices.metrics(id, 6),
    enabled: !!device,
    refetchInterval: 30000,
  });
  const alertsQuery = useQuery({
    queryKey: ["device-alerts", id],
    queryFn: () => api.alerts.list({ device_id: id, limit: 100 }),
    enabled: !!device,
    refetchInterval: 20000,
  });
  const upstreamQuery = useQuery({
    queryKey: ["device-upstream", id],
    queryFn: () => api.devices.upstream(id),
    enabled: !!device,
    refetchInterval: 20000,
  });
  const natQuery = useQuery({
    queryKey: ["device-nat", id],
    queryFn: () => api.devices.nat(id),
    enabled: !!device,
    refetchInterval: 60000,
  });
  const tracesQuery = useQuery({
    queryKey: ["traceroutes", id, "dashboard"],
    queryFn: () => api.automation.traceroutes({ device_id: id, limit: 8 }),
    enabled: !!device,
    staleTime: 15000,
  });

  const interfaces = device?.interfaces ?? [];
  const runningCount = interfaces.filter((iface) => iface.running && !iface.disabled).length;
  const disabledCount = interfaces.filter((iface) => iface.disabled).length;
  const downCount = interfaces.length - runningCount - disabledCount;
  const fiberCount = interfaces.filter((iface) => iface.sfp_present).length;
  const errorCount = interfaces.reduce((total, iface) => total + iface.rx_errors + iface.tx_errors, 0);
  const dropCount = interfaces.reduce((total, iface) => total + iface.rx_drops + iface.tx_drops, 0);
  const routeSummary = device?.route_summary ?? {};
  const routeProtocols = Object.entries(routeSummary.protocols ?? {}).sort((a, b) => b[1] - a[1]);
  const natSummary = natQuery.data?.summary;

  const openAlerts = useMemo(
    () => (alertsQuery.data ?? []).filter((alert) => alert.status !== "resolved"),
    [alertsQuery.data]
  );
  const criticalAlerts = openAlerts.filter((alert) => alert.severity === "critical").length;

  const resourceData = useMemo(
    () =>
      (metricsQuery.data ?? []).map((point) => ({
        ts: point.ts,
        cpu: point.cpu_load,
        memory: point.memory_used_pct,
      })),
    [metricsQuery.data]
  );

  const upstream = upstreamQuery.data;
  const state = upstream?.status.state ?? "unknown";
  const effectiveInterface = upstream?.effective_interface ?? "";

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["device", id] });
    queryClient.invalidateQueries({ queryKey: ["device-metrics", id] });
    queryClient.invalidateQueries({ queryKey: ["device-alerts", id] });
    queryClient.invalidateQueries({ queryKey: ["device-upstream", id] });
    queryClient.invalidateQueries({ queryKey: ["device-nat", id] });
    queryClient.invalidateQueries({ queryKey: ["upstream-daily", id] });
    queryClient.invalidateQueries({ queryKey: ["upstream-day-traffic", id] });
    queryClient.invalidateQueries({ queryKey: ["upstream-day-optics", id] });
  };

  if (deviceQuery.isLoading) return <LoadingBlock label="Loading router dashboard…" />;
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
              {device.open_alerts ? <Badge tone="warning">{device.open_alerts} open alerts</Badge> : null}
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
          <Button variant="ghost" onClick={refresh} loading={deviceQuery.isFetching}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
          <LinkButton to={`/devices/${device.id}`} variant="secondary">
            <LayoutDashboard className="h-4 w-4" /> Device detail
          </LinkButton>
        </div>
      </div>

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
              <span className="text-slate-500">Failures</span>
              <span className={`font-mono ${device.consecutive_failures ? "text-rose-300" : "text-slate-300"}`}>
                {device.consecutive_failures}
              </span>
            </div>
          </div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">
              Interfaces &amp; alerts
            </p>
            <PlugZap className="h-4 w-4 text-slate-600" />
          </div>
          <div className="mt-3 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Running</span>
              <span className="font-mono text-emerald-300">
                {runningCount}/{interfaces.length}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Open alerts</span>
              <span className={`font-mono ${openAlerts.length ? "text-amber-300" : "text-slate-300"}`}>
                {openAlerts.length}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-slate-500">
                <Thermometer className="h-3.5 w-3.5" /> Temperature
              </span>
              <span className="font-mono text-slate-300">
                {device.temperature != null ? `${device.temperature.toFixed(0)} °C` : "—"}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Poll interval</span>
              <span className="font-mono text-slate-300">{device.poll_interval_seconds}s</span>
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">NAT</p>
            <ShieldCheck className="h-4 w-4 text-slate-600" />
          </div>
          <p className="mt-2 text-[26px] font-semibold leading-none tracking-tight text-slate-100">
            {natSummary ? natSummary.total : "—"}
            <span className="ml-2 text-xs font-normal text-slate-500">rules</span>
          </p>
          <div className="mt-3 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Enabled</span>
              <span className="font-mono text-emerald-300">{natSummary ? natSummary.enabled : "—"}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Matched traffic</span>
              <span className="font-mono text-slate-300">
                {natSummary ? `${formatBytes(natSummary.bytes)} · ${natSummary.packets.toLocaleString()} pkts` : "—"}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {natSummary && Object.keys(natSummary.actions).length ? (
                Object.entries(natSummary.actions).map(([action, count]) => (
                  <span
                    key={action}
                    className="rounded border border-line bg-panel2 px-1.5 py-0.5 text-[10px] text-slate-400"
                  >
                    {action} {count}
                  </span>
                ))
              ) : (
                <span className="text-[11px] text-slate-500">No NAT rules collected yet.</span>
              )}
            </div>
          </div>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">Routing table</p>
            <Route className="h-4 w-4 text-slate-600" />
          </div>
          <p className="mt-2 text-[26px] font-semibold leading-none tracking-tight text-slate-100">
            {routeSummary.total ?? "—"}
            <span className="ml-2 text-xs font-normal text-slate-500">routes</span>
          </p>
          <div className="mt-3 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Active</span>
              <span className="font-mono text-slate-300">{routeSummary.active ?? "—"}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Static · connected</span>
              <span className="font-mono text-slate-300">
                {routeSummary.static ?? 0} · {routeSummary.connected ?? 0}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {routeProtocols.length ? (
                routeProtocols.map(([protocol, count]) => (
                  <span
                    key={protocol}
                    className="rounded border border-line bg-panel2 px-1.5 py-0.5 text-[10px] capitalize text-slate-400"
                  >
                    {protocol} {count}
                  </span>
                ))
              ) : (
                <span className="text-[11px] text-slate-500">Route summary will appear after the next poll.</span>
              )}
            </div>
          </div>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">Interfaces</p>
            <Cable className="h-4 w-4 text-slate-600" />
          </div>
          <p className="mt-2 text-[26px] font-semibold leading-none tracking-tight text-slate-100">
            {runningCount}
            <span className="ml-1 text-sm font-normal text-slate-500">/ {interfaces.length} up</span>
          </p>
          <div className="mt-3 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Down · disabled</span>
              <span className="font-mono text-slate-300">
                {downCount} · {disabledCount}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Fiber modules</span>
              <span className="font-mono text-slate-300">{fiberCount}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Errors · drops</span>
              <span className="font-mono text-slate-300">
                {errorCount} · {dropCount}
              </span>
            </div>
          </div>
        </Card>
      </div>

      <InterfaceTrafficSection
        key={device.id}
        deviceId={device.id}
        interfaces={interfaces}
        upstreamInterface={effectiveInterface}
      />

      <Card>
        <CardHeader
          title="Upstream daily performance"
          subtitle={
            effectiveInterface
              ? `${effectiveInterface} · ${upstream?.status.targets ?? 0} target(s) · probes run from the router`
              : "Detecting the upstream interface and probing it from the router"
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={stateTone(state)} dot={state === "ok" || state === "warning" || state === "critical"}>
                {STATE_LABEL[state] ?? state}
              </Badge>
              <LinkButton to={`/devices/${device.id}`} variant="ghost" size="sm">
                Upstream panel
              </LinkButton>
            </div>
          }
        />
        <div className="space-y-4 px-5 pb-5 pt-4">
          {upstreamQuery.isLoading ? (
            <p className="py-6 text-center text-xs text-slate-500">Detecting upstream interface…</p>
          ) : (
            <UpstreamDailySection
              deviceId={device.id}
              interfaces={interfaces}
              effectiveInterface={effectiveInterface}
              lossWarningPct={upstream?.config.loss_warning_pct}
              lossCriticalPct={upstream?.config.loss_critical_pct}
            />
          )}
        </div>
      </Card>

      <Card>
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <History className="h-4 w-4 text-slate-500" /> Recent traceroutes
            </span>
          }
          subtitle="Saved traces from this router, with the AS number and organization of each public hop captured at run time."
          actions={
            <LinkButton to={`/devices/${device.id}`} variant="ghost" size="sm">
              Open diagnostics
            </LinkButton>
          }
        />
        <div className="px-5 pb-5 pt-4">
          {tracesQuery.isLoading ? (
            <p className="py-6 text-center text-xs text-slate-500">Loading saved traces…</p>
          ) : tracesQuery.data?.length ? (
            <SavedTraceList runs={tracesQuery.data} />
          ) : (
            <div className="flex items-start gap-2 rounded-md border border-dashed border-line px-4 py-5 text-xs text-slate-500">
              <Route className="mt-0.5 h-4 w-4" />
              <span>
                No saved traceroutes yet. Run one from Diagnostics on the device page and the path's networks will
                appear here.
              </span>
            </div>
          )}
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="CPU & memory · 6h"
            subtitle="Rolling resource usage sampled on every poll"
            actions={<ChartLegend items={[{ label: "CPU", color: "#1d4ed8" }, { label: "Memory", color: "#64748b" }]} />}
          />
          <div className="px-3 pb-4 pt-3">
            {resourceData.length ? (
              <ResourceChart data={resourceData} height={250} />
            ) : (
              <div className="flex h-[250px] items-center justify-center text-xs text-slate-500">
                No resource samples yet.
              </div>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Alerts needing attention"
            subtitle={`${openAlerts.length} unresolved${criticalAlerts ? ` · ${criticalAlerts} critical` : ""}`}
            actions={
              <Link to="/alerts" className="text-[11px] text-accent hover:underline">
                All alerts
              </Link>
            }
          />
          <div className="px-5 pb-4 pt-1">
            {openAlerts.length ? (
              <ul>
                {openAlerts.slice(0, 5).map((alert) => (
                  <li key={alert.id} className="flex items-start gap-2 border-b border-line/40 py-2.5 last:border-0">
                    <SeverityBadge severity={alert.severity} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-slate-200">{alert.title}</p>
                      <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-slate-500">{alert.message}</p>
                    </div>
                    <span className="shrink-0 text-[10px] text-slate-500">{formatAgo(alert.last_seen_at)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="flex flex-col items-center py-8 text-center">
                <AlertTriangle className="h-5 w-5 text-slate-600" />
                <p className="mt-2 text-xs text-slate-400">No open alerts</p>
                <p className="mt-0.5 text-[11px] text-slate-500">This router is within all configured thresholds.</p>
              </div>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
