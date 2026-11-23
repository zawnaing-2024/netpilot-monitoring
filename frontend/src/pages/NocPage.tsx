import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import {
  Activity,
  BellRing,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileWarning,
  Gauge,
  RefreshCw,
  Router,
  ShieldAlert,
  Siren,
  WifiOff,
} from "lucide-react";
import { api, type NocDeviceRow, type NocOverview, type UpstreamLink, type UpstreamPayload } from "../lib/api";
import { formatAgo, formatDateTime, formatUptime } from "../lib/format";
import { NocGraphBoard } from "../components/NocGraphBoard";
import { NocNetworkSummary } from "../components/NocNetworkSummary";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorMessage,
  LoadingBlock,
  PageHeader,
  Select,
  SeverityBadge,
  StatCard,
  StatusBadge,
  type Tone,
} from "../components/ui";

const WINDOWS = [
  { hours: 24, label: "Last 24 hours" },
  { hours: 48, label: "Last 48 hours" },
  { hours: 168, label: "Last 7 days" },
];

function duration(seconds: number | null | undefined) {
  if (seconds == null) return "—";
  const value = Math.max(0, Math.round(seconds));
  if (value < 60) return `${value}s`;
  const minutes = Math.floor(value / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

function availabilityTone(value: number | null | undefined): Tone {
  if (value == null) return "muted";
  if (value >= 99.5) return "success";
  if (value >= 98) return "warning";
  return "danger";
}

function availabilityBar(value: number | null | undefined) {
  if (value == null) return "bg-slate-600";
  if (value >= 99.5) return "bg-emerald-400";
  if (value >= 98) return "bg-amber-400";
  return "bg-rose-400";
}

function loadTone(value: number | null, warning: number, critical: number) {
  if (value == null) return "text-slate-600";
  if (value >= critical) return "text-rose-300";
  if (value >= warning) return "text-amber-300";
  return "text-slate-300";
}

function wanSlaTone(state: string | undefined): Tone {
  if (state === "meets") return "success";
  if (state === "breach") return "danger";
  return "muted";
}

function wanSlaLabel(state: string | undefined) {
  if (state === "meets") return "SLA met";
  if (state === "breach") return "SLA breach";
  return "SLA —";
}

function wanUtilTone(link: UpstreamLink): Tone {
  if (link.utilization_pct != null && link.utilization_pct >= link.critical_pct) return "danger";
  if (link.utilization_pct != null && link.utilization_pct >= link.warning_pct) return "warning";
  return "success";
}

function pct(value: number | null | undefined, digits = 2) {
  return value == null ? "—" : `${value.toFixed(digits)}%`;
}

function scopeLabel(window: NocOverview["maintenance"]["active"][number]) {
  if (window.scope === "device") return window.device_name ?? `Device ${window.device_id}`;
  if (window.scope === "site") return window.site_name ?? `Site ${window.site_id}`;
  return "Entire fleet";
}

function DeviceRow({ device, upstream }: { device: NocDeviceRow; upstream?: UpstreamPayload }) {
  const sla = upstream?.sla.windows["24h"].overall;
  const weekly = upstream?.sla.windows["7d"].overall;
  const link = upstream?.link;
  const wanCount = (upstream?.links ?? []).filter((item) => item.monitored !== false).length;
  return (
    <tr>
      <td>
        <div className="flex flex-wrap items-center gap-1.5">
          <Link
            to={`/devices/${device.id}`}
            className="text-sm font-medium text-slate-200 underline-offset-4 hover:text-accent hover:underline"
          >
            {device.name}
          </Link>
          <StatusBadge status={device.status} />
          {device.in_maintenance ? <Badge tone="info">maintenance</Badge> : null}
          {device.poll_stale ? <Badge tone="warning">poll stale</Badge> : null}
        </div>
        <p className="mt-0.5 text-[11px] text-slate-500">
          {device.site_name ?? "No site"} · up {formatUptime(device.uptime_seconds)}
        </p>
      </td>
      <td>
        <div className="flex items-center gap-2">
          <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-700/60">
            <div
              className={clsx("h-full rounded-full", availabilityBar(device.availability_pct))}
              style={{ width: `${device.availability_pct ?? 0}%` }}
            />
          </div>
          <span className="w-14 text-xs tabular-nums text-slate-300">
            {device.availability_pct == null ? "—" : `${device.availability_pct.toFixed(2)}%`}
          </span>
        </div>
        <p className="mt-1 text-[11px] text-slate-500">
          {device.samples} samples · {device.gaps} gap{device.gaps === 1 ? "" : "s"} ·{" "}
          {device.reboots} reboot{device.reboots === 1 ? "" : "s"}
          {device.collector_gaps ? ` · ${device.collector_gaps} collector gap${device.collector_gaps === 1 ? "" : "s"}` : ""}
        </p>
      </td>
      <td>
        {sla ? (
          <div className="flex flex-col items-start gap-1">
            <Badge tone={wanSlaTone(sla.state)}>{wanSlaLabel(sla.state)}</Badge>
            <span className="text-[11px] text-slate-500">
              {pct(sla.availability_pct)} · target {pct(sla.availability_target_pct, 1)}
            </span>
            <span className="text-[10px] text-slate-600">
              7d {wanSlaLabel(weekly?.state).replace("SLA ", "")}
            </span>
          </div>
        ) : (
          <span className="text-[11px] text-slate-600">—</span>
        )}
      </td>
      <td>
        {link ? (
          link.utilization_pct != null ? (
            <div className="flex flex-col items-start gap-1">
              <Badge tone={wanUtilTone(link)}>{link.utilization_pct.toFixed(0)}%</Badge>
              <span className="text-[11px] text-slate-500">peak 24h {pct(link.peak_24h_pct, 0)}</span>
              <span className="truncate text-[10px] text-slate-600">
                {link.interface}
                {wanCount > 1 ? ` · ${wanCount} WANs` : ""}
              </span>
            </div>
          ) : (
            <div
              className="flex flex-col items-start gap-1"
              title="Set the purchased capacity for this link in the device's Upstream links list"
            >
              <Badge tone="muted">no speed</Badge>
              <span className="text-[10px] text-slate-500">set capacity</span>
              <span className="truncate text-[10px] text-slate-600">
                {link.interface}
                {wanCount > 1 ? ` · ${wanCount} WANs` : ""}
              </span>
            </div>
          )
        ) : (
          <span className="text-[11px] text-slate-600">—</span>
        )}
      </td>
      <td>
        <p className={clsx("text-xs tabular-nums", loadTone(device.cpu_load, 80, 90))}>
          CPU {device.cpu_load == null ? "—" : `${device.cpu_load.toFixed(0)}%`}
        </p>
        <p className={clsx("text-xs tabular-nums", loadTone(device.memory_used_pct, 85, 93))}>
          MEM {device.memory_used_pct == null ? "—" : `${device.memory_used_pct.toFixed(0)}%`}
        </p>
      </td>
      <td>
        <p className="text-xs text-slate-300">{formatAgo(device.last_polled_at)}</p>
        <p className="text-[11px] text-slate-500">
          seen {formatAgo(device.last_seen_at)} · every {device.poll_interval_seconds}s
        </p>
      </td>
      <td>
        {device.open_alerts ? (
          <div className="flex items-center gap-1.5">
            <Badge tone={device.critical_alerts ? "danger" : "warning"}>{device.open_alerts} open</Badge>
            {device.critical_alerts ? <span className="text-[11px] text-rose-300">{device.critical_alerts} crit</span> : null}
          </div>
        ) : (
          <span className="text-[11px] text-slate-600">clear</span>
        )}
      </td>
      <td>
        {device.backup_enabled ? (
          <div className="flex flex-col gap-1">
            <span className="text-xs text-slate-300">
              {device.backup_age_hours == null ? "never" : `${duration(device.backup_age_hours * 3600)} old`}
            </span>
            {device.backup_status === "error" ? (
              <Badge tone="danger">failed</Badge>
            ) : device.backup_stale ? (
              <Badge tone="warning">stale</Badge>
            ) : (
              <Badge tone="success">ok</Badge>
            )}
          </div>
        ) : (
          <span className="text-[11px] text-slate-600">disabled</span>
        )}
      </td>
    </tr>
  );
}

export default function NocPage() {
  const [hours, setHours] = useState(24);
  const query = useQuery({
    queryKey: ["noc", hours],
    queryFn: () => api.nocOverview(hours),
    refetchInterval: 30000,
  });
  const data = query.data;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations"
        title="NOC board"
        description="Read-only operating picture assembled from poll history, alerts, maintenance windows, interface state, log severity and backup age. Nothing on this page writes to a router."
        actions={
          <>
            <Select value={hours} onChange={(event) => setHours(Number(event.target.value))} className="w-auto">
              {WINDOWS.map((entry) => (
                <option key={entry.hours} value={entry.hours}>
                  {entry.label}
                </option>
              ))}
            </Select>
            <Button variant="ghost" onClick={() => query.refetch()} loading={query.isFetching}>
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
          </>
        }
      />

      {query.isError ? (
        <ErrorMessage message={query.error instanceof Error ? query.error.message : "Unable to load NOC data"} />
      ) : null}
      {query.isLoading || !data ? <LoadingBlock label="Building NOC picture…" /> : null}

      {data ? <NocContent data={data} /> : null}

      {data ? (
        <p className="text-[11px] text-slate-600">
          Generated {formatDateTime(data.generated_at)} · auto-refresh 30s · window {data.window.hours}h ·
          monitoring only, no configuration changes
        </p>
      ) : null}
    </div>
  );
}

function NocContent({ data }: { data: NocOverview }) {
  const { sla, alerts, links, logs, backups, maintenance, incidents, devices } = data;
  const activeAlerts = alerts.open + alerts.acknowledged;
  const agingMax = Math.max(1, ...alerts.aging.map((bucket) => bucket.count));
  const upstreamQueries = useQueries({
    queries: devices.map((device) => ({
      queryKey: ["device-upstream", device.id],
      queryFn: () => api.devices.upstream(device.id),
      refetchInterval: 60000,
      staleTime: 30000,
    })),
  });
  const slaBreaches = devices.flatMap((device, index) => {
    const check = upstreamQueries[index]?.data?.sla.windows["24h"].overall;
    return check?.state === "breach" ? [{ device, check }] : [];
  });
  const hotLinks = devices.flatMap((device, index) => {
    const links = upstreamQueries[index]?.data?.links ?? [];
    return links
      .filter(
        (link) =>
          link.monitored !== false &&
          link.utilization_pct != null &&
          link.utilization_pct >= link.warning_pct
      )
      .map((link) => ({ device, link }));
  });

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <StatCard
          label="Fleet availability"
          value={sla.availability_pct == null ? "—" : `${sla.availability_pct.toFixed(2)}%`}
          hint={`${sla.devices_reporting}/${sla.devices_enabled} reporting · ${sla.gaps} device gap${
            sla.gaps === 1 ? "" : "s"
          } · ${sla.reboots} reboot${sla.reboots === 1 ? "" : "s"}`}
          icon={Gauge}
          tone={
            sla.availability_pct == null
              ? "default"
              : sla.availability_pct >= 99.5
                ? "success"
                : sla.availability_pct >= 98
                  ? "warning"
                  : "danger"
          }
        />
        <StatCard
          label="Devices online"
          value={`${sla.devices_online}/${sla.devices_total}`}
          hint={`${sla.devices_offline} offline`}
          icon={Router}
          tone={sla.devices_offline ? "danger" : "success"}
        />
        <StatCard
          label="Open alerts"
          value={activeAlerts}
          hint={`${alerts.open} unacknowledged · ${alerts.suppressed} suppressed`}
          icon={BellRing}
          tone={alerts.critical ? "danger" : activeAlerts ? "warning" : "success"}
        />
        <StatCard
          label="Critical"
          value={alerts.critical}
          hint={alerts.critical ? "needs immediate triage" : "no critical alerts"}
          icon={ShieldAlert}
          tone={alerts.critical ? "danger" : "success"}
        />
        <StatCard
          label="Open incidents"
          value={incidents.length}
          hint={incidents.length ? `oldest ${duration(incidents[0]?.age_seconds)}` : "none active"}
          icon={Siren}
          tone={incidents.length ? "warning" : "success"}
        />
        <StatCard
          label="Maintenance"
          value={maintenance.active.length}
          hint={
            maintenance.upcoming.length
              ? `${maintenance.upcoming.length} starting in 24h`
              : "no windows in 24h"
          }
          icon={CalendarClock}
          tone={maintenance.active.length ? "info" : "default"}
        />
      </div>

      <NocGraphBoard />

      <NocNetworkSummary />

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="overflow-hidden xl:col-span-2">
          <CardHeader
            title="Device SLA and health"
            subtitle={`Availability from poll samples over the last ${data.window.hours}h; WAN SLA uses 24h/7d probe windows`}
            actions={
              <span className="text-[11px] text-slate-500">
                {devices.filter((device) => device.enabled).length} enabled
              </span>
            }
          />
          {devices.length === 0 ? (
            <EmptyState icon={Router} title="No devices" description="Add a device to start monitoring." />
          ) : (
            <div className="overflow-x-auto">
              <table className="table-base min-w-[980px]">
                <thead>
                  <tr>
                    <th>Device</th>
                    <th>Availability</th>
                    <th>WAN SLA</th>
                    <th>Link util</th>
                    <th>Load</th>
                    <th>Last poll</th>
                    <th>Alerts</th>
                    <th>Backup</th>
                  </tr>
                </thead>
                <tbody>
                  {devices.map((device, index) => (
                    <DeviceRow key={device.id} device={device} upstream={upstreamQueries[index]?.data} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Alert queue"
            subtitle="Open and acknowledged alerts, with response times for the window"
            actions={<Badge tone={alerts.critical ? "danger" : activeAlerts ? "warning" : "success"}>{activeAlerts} active</Badge>}
          />
          <div className="space-y-4 px-5 py-4">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-md border border-line bg-panel2 px-2 py-2">
                <p className="text-[10px] uppercase tracking-wide text-slate-500">Oldest</p>
                <p className="mt-1 text-sm font-semibold text-slate-200">
                  {duration(alerts.oldest_age_seconds)}
                </p>
              </div>
              <div className="rounded-md border border-line bg-panel2 px-2 py-2">
                <p className="text-[10px] uppercase tracking-wide text-slate-500">MTTA</p>
                <p className="mt-1 text-sm font-semibold text-slate-200">{duration(alerts.mtta_seconds)}</p>
                <p className="text-[10px] text-slate-600">{alerts.acked_count} acked</p>
              </div>
              <div className="rounded-md border border-line bg-panel2 px-2 py-2">
                <p className="text-[10px] uppercase tracking-wide text-slate-500">MTTR</p>
                <p className="mt-1 text-sm font-semibold text-slate-200">{duration(alerts.mttr_seconds)}</p>
                <p className="text-[10px] text-slate-600">{alerts.resolved_count} resolved</p>
              </div>
            </div>

            <div>
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.09em] text-slate-500">
                Age of active alerts
              </p>
              <div className="space-y-1.5">
                {alerts.aging.map((bucket) => (
                  <div key={bucket.label} className="flex items-center gap-2 text-[11px]">
                    <span className="w-14 text-slate-500">{bucket.label}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-700/50">
                      <div
                        className={clsx(
                          "h-full rounded-full",
                          bucket.label === ">24h" || bucket.label === "4–24h" ? "bg-rose-400" : "bg-amber-400"
                        )}
                        style={{ width: `${(bucket.count / agingMax) * 100}%` }}
                      />
                    </div>
                    <span className="w-6 text-right tabular-nums text-slate-300">{bucket.count}</span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.09em] text-slate-500">
                Top alert rules
              </p>
              {alerts.by_rule.length === 0 ? (
                <p className="text-xs text-slate-600">No active alerts.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {alerts.by_rule.map((entry) => (
                    <Badge key={entry.rule} tone="muted">
                      <span className="font-mono">{entry.rule}</span>
                      <span className="text-slate-300">{entry.count}</span>
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            {alerts.upstream_degraded.length ? (
              <div className="rounded-md border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2.5">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-amber-300">
                  <Activity className="h-3.5 w-3.5" /> WAN degraded
                </p>
                <ul className="mt-1.5 space-y-1 text-[11px] text-slate-400">
                  {alerts.upstream_degraded.map((alert) => (
                    <li key={`${alert.device_id ?? "fleet"}`} className="flex items-center justify-between gap-2">
                      <span className="truncate">{alert.device_name ?? "Fleet"}</span>
                      <span className="shrink-0 text-slate-500">
                        {alert.targets} target{alert.targets === 1 ? "" : "s"} · since {formatAgo(alert.since)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {slaBreaches.length ? (
              <div className="rounded-md border border-rose-500/25 bg-rose-500/[0.06] px-3 py-2.5">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-rose-300">
                  <ShieldAlert className="h-3.5 w-3.5" /> Upstream SLA breach
                </p>
                <ul className="mt-1.5 space-y-1 text-[11px] text-slate-400">
                  {slaBreaches.map(({ device, check }) => (
                    <li key={device.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">{device.name}</span>
                      <span className="shrink-0 tabular-nums text-slate-500">
                        {pct(check.availability_pct)} of {pct(check.availability_target_pct, 1)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <Link
              to="/alerts"
              className="block text-xs font-medium text-accent underline-offset-4 hover:underline"
            >
              Open alert workspace →
            </Link>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader
            title="Link health"
            subtitle="Physical links down, optical faults and upstream links near capacity from the latest poll"
            actions={
              <Badge tone={links.down_count + links.optic_fault_count ? "danger" : "success"}>
                {links.down_count + links.optic_fault_count} issue{links.down_count + links.optic_fault_count === 1 ? "" : "s"}
              </Badge>
            }
          />
          <div className="px-5 py-4">
            {links.down.length === 0 && links.optic_faults.length === 0 ? (
              <p className="flex items-center gap-2 text-xs text-emerald-300">
                <CheckCircle2 className="h-4 w-4" /> All monitored physical links up, no optics alarms.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {links.down.map((link) => (
                  <li key={`${link.device_id}-${link.interface}`} className="flex items-start gap-2 text-xs">
                    <WifiOff className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                    <div className="min-w-0">
                      <p className="truncate text-slate-200">
                        {link.device_name} · <span className="font-mono">{link.interface}</span>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {link.iface_type}
                        {link.comment ? ` · ${link.comment}` : ""} · last seen {formatAgo(link.last_seen_at)}
                      </p>
                    </div>
                  </li>
                ))}
                {links.optic_faults.map((optics) => (
                  <li key={`optics-${optics.device_id}-${optics.interface}`} className="flex items-start gap-2 text-xs">
                    <FileWarning className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                    <div className="min-w-0">
                      <p className="truncate text-slate-200">
                        {optics.device_name} · <span className="font-mono">{optics.interface}</span>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {optics.rx_loss ? "RX loss" : ""}
                        {optics.rx_loss && optics.tx_fault ? " · " : ""}
                        {optics.tx_fault ? "TX fault" : ""} · rx {optics.rx_power ?? "—"} dBm · tx{" "}
                        {optics.tx_power ?? "—"} dBm
                      </p>
                    </div>
                  </li>
                ))}
                {links.down_count > links.down.length ? (
                  <li className="text-[11px] text-slate-500">+{links.down_count - links.down.length} more links</li>
                ) : null}
              </ul>
            )}
            {hotLinks.length ? (
              <div className="mt-4 border-t border-line/60 pt-3">
                <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.09em] text-amber-300">
                  <Gauge className="h-3.5 w-3.5" /> Upstream near or over capacity
                </p>
                <ul className="mt-2 space-y-2">
                  {hotLinks.map(({ device, link }) => (
                    <li key={`${device.id}-${link.interface}`} className="flex items-start justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="truncate text-slate-200">
                          {device.name} · <span className="font-mono text-[11px]">{link.interface}</span>
                        </p>
                        <p className="text-[11px] text-slate-500">
                          peak 24h {pct(link.peak_24h_pct, 0)} · warn {pct(link.warning_pct, 0)} · crit{" "}
                          {pct(link.critical_pct, 0)}
                        </p>
                        <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-slate-500">
                          <span className={link.diagnosis?.side === "upstream" ? "text-amber-300" : "text-rose-300"}>
                            {link.diagnosis?.side === "upstream" ? "Upstream issue" : "Our issue"}
                          </span>
                          {link.diagnosis?.actions?.[0] ? ` · ${link.diagnosis.actions[0]}` : ""}
                        </p>
                      </div>
                      <Badge tone={wanUtilTone(link)}>{link.utilization_pct?.toFixed(0)}%</Badge>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Log noise"
            subtitle={`RouterOS warnings and errors received in the last ${logs.window_hours}h`}
            actions={
              <Badge tone={logs.error ? "danger" : logs.warning ? "warning" : "success"}>
                {logs.error} err
              </Badge>
            }
          />
          <div className="px-5 py-4">
            <div className="flex items-baseline gap-4">
              <p className="text-2xl font-semibold tabular-nums text-slate-100">{logs.error}</p>
              <p className="text-xs text-slate-500">errors</p>
              <p className="text-2xl font-semibold tabular-nums text-amber-300">{logs.warning}</p>
              <p className="text-xs text-slate-500">warnings</p>
            </div>
            {logs.top_devices.length === 0 ? (
              <p className="mt-3 flex items-center gap-2 text-xs text-emerald-300">
                <CheckCircle2 className="h-4 w-4" /> No warning or error logs in this period.
              </p>
            ) : (
              <ul className="mt-3 space-y-1.5">
                {logs.top_devices.map((device) => (
                  <li key={device.device_id} className="flex items-center justify-between gap-3 text-xs">
                    <span className="truncate text-slate-300">{device.device_name}</span>
                    <span className="shrink-0 tabular-nums text-slate-500">
                      <span className="text-rose-300">{device.error}</span> err ·{" "}
                      <span className="text-amber-300">{device.warning}</span> warn
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Link
              to="/devices"
              className="mt-3 block text-xs font-medium text-accent underline-offset-4 hover:underline"
            >
              Open device logs →
            </Link>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Backup hygiene"
            subtitle="Config backups that failed or exceeded their interval"
            actions={
              <Badge tone={backups.stale_count ? "warning" : "success"}>{backups.stale_count} due</Badge>
            }
          />
          <div className="px-5 py-4">
            {backups.stale.length === 0 ? (
              <p className="flex items-center gap-2 text-xs text-emerald-300">
                <CheckCircle2 className="h-4 w-4" /> Every enabled backup is fresh.
              </p>
            ) : (
              <ul className="space-y-2">
                {backups.stale.map((backup) => (
                  <li key={backup.device_id} className="flex items-start justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="truncate text-slate-200">{backup.device_name}</p>
                      <p className="text-[11px] text-slate-500">
                        {backup.age_hours == null ? "never backed up" : `${duration(backup.age_hours * 3600)} old`}
                        {backup.status === "error" ? " · last attempt failed" : ""}
                      </p>
                    </div>
                    <Link
                      to={`/devices/${backup.device_id}`}
                      className="shrink-0 text-[11px] font-medium text-accent underline-offset-4 hover:underline"
                    >
                      Inspect
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="overflow-hidden">
          <CardHeader
            title="Active incidents"
            subtitle="Critical alerts grouped into tracked incidents"
            actions={<Badge tone={incidents.length ? "warning" : "success"}>{incidents.length}</Badge>}
          />
          {incidents.length === 0 ? (
            <EmptyState icon={CheckCircle2} title="No active incidents" description="Critical alerts will open an incident here." />
          ) : (
            <div className="divide-y divide-line">
              {incidents.map((incident) => (
                <Link
                  key={incident.id}
                  to={`/incidents/${incident.id}`}
                  className="flex items-start gap-3 px-5 py-3 transition hover:bg-panel2"
                >
                  <SeverityBadge severity={incident.severity} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-slate-200">{incident.title}</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {incident.device_name ?? incident.site_name ?? "Fleet"} · {incident.status} ·{" "}
                      {duration(incident.age_seconds)} old
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Card>

        <Card className="overflow-hidden">
          <CardHeader
            title="Maintenance windows"
            subtitle="Active now and scheduled within 24 hours"
            actions={
              <Badge tone={maintenance.active.length ? "info" : "muted"}>
                {maintenance.active.length} active
              </Badge>
            }
          />
          {maintenance.active.length === 0 && maintenance.upcoming.length === 0 ? (
            <EmptyState
              icon={CalendarClock}
              title="No maintenance scheduled"
              description="Planned windows suppress alerts and appear here while active."
            />
          ) : (
            <div className="divide-y divide-line">
              {maintenance.active.map((window) => (
                <div key={window.id} className="px-5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="info">active</Badge>
                    <p className="text-sm text-slate-200">{window.name}</p>
                    <span className="text-[11px] text-slate-500">ends in {duration(window.remaining_seconds)}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {scopeLabel(window)}
                    {window.reason ? ` · ${window.reason}` : ""}
                  </p>
                </div>
              ))}
              {maintenance.upcoming.map((window) => (
                <div key={window.id} className="px-5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Clock className="h-3.5 w-3.5 text-slate-500" />
                    <p className="text-sm text-slate-200">{window.name}</p>
                    <span className="text-[11px] text-slate-500">
                      starts in {duration(window.starts_in_seconds)}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {scopeLabel(window)} · {formatDateTime(window.starts_at)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
