import { Fragment, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  Building2,
  Plus,
  Radio,
  RefreshCw,
  Router,
  Search,
} from "lucide-react";
import { api, ApiError, type UpstreamLink } from "../lib/api";
import { formatAgo, formatBps, formatUptime, percent } from "../lib/format";
import {
  TRAFFIC_RANGE_LABELS,
  bucketLabel,
  trafficWindow,
  type TrafficPreset,
} from "../lib/traffic";
import { ChartLegend, ResourceChart, TrafficChart, TrafficHistoryChart } from "../components/charts";
import { AppTrafficCard } from "../components/AppTrafficCard";
import { TrafficRangePicker } from "../components/TrafficRangePicker";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorMessage,
  LinkButton,
  LoadingBlock,
  PageHeader,
  ProgressBar,
  StatusBadge,
  StatusDot,
} from "../components/ui";
import { SeverityIcon } from "../components/AlertTable";
import { NetworkSummaryCards } from "../components/NetworkSummaryCards";

function cpuTone(value: number | null | undefined) {
  if (value == null) return undefined;
  if (value >= 95) return "danger" as const;
  if (value >= 85) return "warning" as const;
  return "success" as const;
}

function wanSlaTone(state: string | undefined) {
  if (state === "meets") return "success" as const;
  if (state === "breach") return "danger" as const;
  return "muted" as const;
}

function wanSlaLabel(state: string | undefined) {
  if (state === "meets") return "SLA met";
  if (state === "breach") return "SLA breach";
  return "SLA —";
}

function wanUtilTone(link: UpstreamLink) {
  if (link.utilization_pct != null && link.utilization_pct >= link.critical_pct) return "danger" as const;
  if (link.utilization_pct != null && link.utilization_pct >= link.warning_pct) return "warning" as const;
  return "success" as const;
}

function pct(value: number | null | undefined, digits = 2) {
  return value == null ? "—" : `${value.toFixed(digits)}%`;
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["dashboard"],
    queryFn: api.dashboard,
    refetchInterval: 15000,
  });

  const [trafficPreset, setTrafficPreset] = useState<TrafficPreset>("day");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const trafficRange = trafficWindow(trafficPreset, customStart, customEnd);
  const fleetTrafficQuery = useQuery({
    queryKey: ["dashboard-traffic-by-type", trafficPreset, customStart, customEnd],
    queryFn: () => {
      const window = trafficWindow(trafficPreset, customStart, customEnd);
      if (!window) throw new ApiError(422, "Pick a valid custom date range");
      return api.dashboardTraffic(window);
    },
    enabled: !!trafficRange,
    refetchInterval: 30000,
  });
  const networkQuery = useQuery({
    queryKey: ["fleet-network-overview", ""],
    queryFn: () => api.devices.networkOverview(),
    refetchInterval: 60000,
  });
  const upstreamQueries = useQueries({
    queries: (data?.devices ?? []).map((device) => ({
      queryKey: ["device-upstream", device.id],
      queryFn: () => api.devices.upstream(device.id),
      refetchInterval: 60000,
      staleTime: 30000,
    })),
  });

  if (isLoading) return <LoadingBlock label="Loading network overview…" />;
  if (isError) {
    return (
      <div className="space-y-4">
        <PageHeader title="Dashboard" />
        <ErrorMessage message={error instanceof Error ? error.message : "Unable to load the dashboard"} />
        <Button onClick={() => refetch()}>
          <RefreshCw className="h-4 w-4" /> Retry
        </Button>
      </div>
    );
  }
  if (!data) return null;

  const stats = data.stats;
  const onboarding = stats.devices_total === 0;
  const fleetTraffic = fleetTrafficQuery.data;
  const network = networkQuery.data;
  const wanBreaches = data.devices.flatMap((device, index) => {
    const sla = upstreamQueries[index]?.data?.sla.windows["24h"].overall;
    return sla?.state === "breach" ? [{ device, sla }] : [];
  });
  const hotLinks = data.devices.flatMap((device, index) => {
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
      <PageHeader
        eyebrow="Overview"
        title="Network overview"
        description="Device health, interface traffic and active alerts across every managed site."
        actions={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                refetch();
                networkQuery.refetch();
              }}
              loading={isFetching || networkQuery.isFetching}
            >
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
            <LinkButton to="/devices" state={{ openNew: true }}>
              <Plus className="h-4 w-4" /> Add device
            </LinkButton>
          </>
        }
      />

      {onboarding ? (
        <Card className="overflow-hidden">
          <div className="grid gap-6 p-6 md:grid-cols-[1.2fr_1fr]">
            <div>
              <Badge tone="accent" dot>
                Getting started
              </Badge>
              <h2 className="mt-3 text-xl font-semibold text-slate-100">Onboard your first MikroTik router</h2>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-400">
                NetPilot polls RouterOS directly. Create a site, register the router with its management IP and API
                credentials, and telemetry will start flowing within one polling interval.
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                <LinkButton to="/sites" variant="secondary">
                  <Building2 className="h-4 w-4" /> 1 · Create a site
                </LinkButton>
                <LinkButton to="/devices" state={{ openNew: true }}>
                  <Plus className="h-4 w-4" /> 2 · Add a router
                </LinkButton>
              </div>
            </div>
            <div className="rounded-md border border-line/70 bg-panel2/50 p-4 font-mono text-[11px] leading-relaxed text-slate-400">
              <p className="mb-2 text-slate-500"># RouterOS prerequisites</p>
              <p className="text-slate-300">/ip service enable www-ssl</p>
              <p className="text-slate-300">/ip service set www-ssl certificate=...</p>
              <p className="text-slate-300">/user add name=netpilot group=read</p>
              <p className="mt-2 text-slate-500"># or the native API</p>
              <p className="text-slate-300">/ip service enable api</p>
              <p className="text-slate-500"># then add the device →</p>
            </div>
          </div>
        </Card>
      ) : null}

      <NetworkSummaryCards
        nat={
          network
            ? { total: network.totals.nat_rules, enabled: network.totals.nat_enabled, actions: network.totals.nat_actions }
            : null
        }
        routing={
          network
            ? {
                total: network.totals.routes,
                active: network.totals.routes_active,
                protocols: network.totals.route_protocols,
              }
            : null
        }
        interfaces={
          network
            ? {
                total: network.totals.interfaces,
                up: network.totals.interfaces_up,
                down: network.totals.interfaces_down,
                fiber: network.totals.interfaces_fiber,
              }
            : null
        }
        logs={{
          total: stats.logs_24h,
          warning: stats.logs_warning_24h,
          error: stats.logs_error_24h,
          window: "last 24h",
        }}
        alerts={{
          open: stats.alerts_open,
          critical: stats.alerts_critical,
          acknowledged: stats.alerts_acknowledged,
        }}
      />

      <Card>
        <CardHeader
          title="Traffic by interface type"
          subtitle={`Aggregated Rx/Tx across all devices · ${
            trafficPreset === "custom" && trafficRange
              ? `${customStart} → ${customEnd}`
              : TRAFFIC_RANGE_LABELS[trafficPreset]
          }${fleetTraffic ? ` · ${bucketLabel(fleetTraffic.bucket_seconds)}` : ""}`}
          actions={<ChartLegend items={[{ label: "Rx", color: "#1d4ed8" }, { label: "Tx", color: "#0f766e" }]} />}
        />
        <div className="border-b border-line/40 px-5 py-3">
          <TrafficRangePicker
            preset={trafficPreset}
            onPresetChange={setTrafficPreset}
            customStart={customStart}
            customEnd={customEnd}
            onCustomStartChange={setCustomStart}
            onCustomEndChange={setCustomEnd}
            valid={!!trafficRange}
          />
        </div>

        {fleetTrafficQuery.isError ? (
          <div className="px-5 py-6">
            <ErrorMessage
              message={
                fleetTrafficQuery.error instanceof Error
                  ? fleetTrafficQuery.error.message
                  : "Unable to load fleet traffic"
              }
            />
          </div>
        ) : !fleetTraffic ? (
          <div className="flex h-[180px] items-center justify-center text-xs text-slate-500">
            Loading traffic by interface type…
          </div>
        ) : (
          <div className="grid gap-3 p-4 md:grid-cols-2">
            {fleetTraffic.categories.map((category) => {
              const sides = [
                { key: "rx", label: "Rx", color: "#1d4ed8", summary: category.summary.rx },
                { key: "tx", label: "Tx", color: "#0f766e", summary: category.summary.tx },
              ];
              return (
                <div key={category.key} className="rounded-md border border-line/70 bg-panel2/30 p-3">
                  <p className="text-sm font-medium text-slate-200">{category.label}</p>
                  <p className="text-[11px] text-slate-500">
                    {category.interface_count} interface{category.interface_count === 1 ? "" : "s"}
                    {category.link_bps ? ` · ${formatBps(category.link_bps)} capacity` : ""}
                  </p>

                  <div className="mt-3 grid grid-cols-[auto_repeat(4,minmax(0,1fr))] gap-x-2 gap-y-1 text-[10px]">
                    <span />
                    <span className="text-slate-500">Current</span>
                    <span className="text-slate-500">Average</span>
                    <span className="text-slate-500">Min</span>
                    <span className="text-slate-500">Max</span>
                    {sides.map((side) => (
                      <Fragment key={side.key}>
                        <span className="flex items-center gap-1 text-slate-400">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: side.color }} />
                          {side.label}
                        </span>
                        <span className="font-mono text-slate-300">{formatBps(side.summary.current)}</span>
                        <span className="font-mono text-slate-300">{formatBps(side.summary.avg)}</span>
                        <span className="font-mono text-slate-300">{formatBps(side.summary.min)}</span>
                        <span className="font-mono text-slate-300">{formatBps(side.summary.max)}</span>
                      </Fragment>
                    ))}
                  </div>

                  <div className="mt-2">
                    {category.points.length ? (
                      <TrafficHistoryChart
                        data={category.points}
                        bucketSeconds={fleetTraffic.bucket_seconds}
                        height={150}
                      />
                    ) : (
                      <div className="flex h-[150px] items-center justify-center text-[11px] text-slate-600">
                        {category.interface_count
                          ? "No samples in this range."
                          : "No interfaces in this category."}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <AppTrafficCard />

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="Aggregate throughput"
            subtitle="Sum of all interface rates · last hour"
            actions={<ChartLegend items={[{ label: "Rx", color: "#1d4ed8" }, { label: "Tx", color: "#0f766e" }]} />}
          />
          <div className="px-3 py-4">
            {data.traffic.length ? (
              <TrafficChart data={data.traffic} height={280} />
            ) : (
              <div className="flex h-[280px] flex-col items-center justify-center gap-2 text-xs text-slate-500">
                <Activity className="h-5 w-5 text-slate-600" />
                Waiting for interface samples — charts appear after the first two polls.
              </div>
            )}
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader
              title="Fleet CPU & memory"
              subtitle="Average across online devices · 6h"
              actions={<ChartLegend items={[{ label: "CPU", color: "#1d4ed8" }, { label: "Memory", color: "#64748b" }]} />}
            />
            <div className="px-3 py-4">
              {data.cpu_series.length ? (
                <ResourceChart data={data.cpu_series} height={280} />
              ) : (
                <div className="flex h-[280px] items-center justify-center text-xs text-slate-500">
                  No resource history yet.
                </div>
              )}
            </div>
          </Card>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="Devices"
            subtitle={`${stats.devices_online} online · ${stats.devices_total} registered`}
            actions={
              <Link to="/devices" className="flex items-center gap-1 text-xs text-accent hover:underline">
                View all <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            }
          />
          {data.devices.length ? (
            <div className="overflow-x-auto">
              <table className="table-base">
                <thead>
                  <tr>
                    <th>Device</th>
                    <th>Site</th>
                    <th>Status</th>
                    <th>CPU</th>
                    <th>Memory</th>
                    <th>Uptime</th>
                    <th>Alerts</th>
                    <th>WAN SLA</th>
                    <th>Link util</th>
                    <th>Last poll</th>
                  </tr>
                </thead>
                <tbody>
                  {data.devices.map((device, index) => {
                    const upstream = upstreamQueries[index]?.data;
                    const sla = upstream?.sla.windows["24h"].overall;
                    const weekly = upstream?.sla.windows["7d"].overall;
                    const link = upstream?.link;
                    const wanCount = (upstream?.links ?? []).filter(
                      (item) => item.monitored !== false
                    ).length;
                    return (
                    <tr key={device.id} onClick={() => navigate(`/devices/${device.id}`)} className="cursor-pointer">
                      <td>
                        <p className="font-medium text-slate-200">{device.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {device.identity || device.host} · {device.protocol === "rest" ? "REST" : "API"}
                        </p>
                      </td>
                      <td className="text-xs text-slate-400">{device.site_name ?? "—"}</td>
                      <td>
                        <StatusBadge status={device.status} />
                      </td>
                      <td>
                        <div className="flex items-center gap-2">
                          <ProgressBar value={device.cpu_load} tone={cpuTone(device.cpu_load)} className="w-16" />
                          <span className="w-10 text-xs text-slate-400">{percent(device.cpu_load)}</span>
                        </div>
                      </td>
                      <td>
                        <div className="flex items-center gap-2">
                          <ProgressBar value={device.memory_used_pct} tone={cpuTone(device.memory_used_pct)} className="w-16" />
                          <span className="w-10 text-xs text-slate-400">{percent(device.memory_used_pct)}</span>
                        </div>
                      </td>
                      <td className="text-xs text-slate-400">{formatUptime(device.uptime_seconds)}</td>
                      <td>
                        {device.open_alerts ? (
                          <Badge tone="warning">{device.open_alerts}</Badge>
                        ) : (
                          <span className="text-xs text-slate-600">0</span>
                        )}
                      </td>
                      <td>
                        {sla ? (
                          <div className="flex flex-col items-start gap-1">
                            <Badge tone={wanSlaTone(sla.state)}>{wanSlaLabel(sla.state)}</Badge>
                            <span className="text-[10px] text-slate-500">
                              {pct(sla.availability_pct)} · target {pct(sla.availability_target_pct, 1)}
                            </span>
                            <span className="text-[10px] text-slate-600">7d {wanSlaLabel(weekly?.state).replace("SLA ", "")}</span>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-600">—</span>
                        )}
                      </td>
                      <td>
                        {link ? (
                          link.utilization_pct != null ? (
                            <div className="flex flex-col items-start gap-1">
                              <Badge tone={wanUtilTone(link)}>{link.utilization_pct.toFixed(0)}%</Badge>
                              <span className="text-[10px] text-slate-500">
                                <span className="font-mono">{link.interface}</span>
                                {wanCount > 1 ? ` · ${wanCount} WANs` : ""}
                              </span>
                              <span className="text-[10px] text-slate-600">
                                peak 24h {pct(link.peak_24h_pct, 0)}
                              </span>
                            </div>
                          ) : (
                            <div
                              className="flex flex-col items-start gap-1"
                              title="Set the purchased capacity for this link in the device's Upstream links list"
                            >
                              <Badge tone="muted">no speed</Badge>
                              <span className="text-[10px] text-slate-500">set capacity</span>
                              {wanCount > 1 ? (
                                <span className="text-[10px] text-slate-600">{wanCount} WANs</span>
                              ) : null}
                            </div>
                          )
                        ) : (
                          <span className="text-xs text-slate-600">—</span>
                        )}
                      </td>
                      <td className="text-xs text-slate-400">{formatAgo(device.last_polled_at)}</td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              icon={Router}
              title="No devices yet"
              description="Add your first MikroTik router to start collecting telemetry."
              action={
                <LinkButton to="/devices" state={{ openNew: true }}>
                  <Plus className="h-4 w-4" /> Add device
                </LinkButton>
              }
            />
          )}
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader
              title="Open alerts"
            subtitle="Highest priority first"
            actions={
              <Link to="/alerts" className="flex items-center gap-1 text-xs text-accent hover:underline">
                All alerts <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            }
          />
          <div className="divide-y divide-line/40">
            {data.recent_alerts.length ? (
              data.recent_alerts.map((alert) => (
                <Link key={alert.id} to="/alerts" className="flex items-start gap-3 px-5 py-3 transition hover:bg-white/[0.02]">
                  <SeverityIcon severity={alert.severity} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-slate-200">{alert.title}</p>
                    <p className="mt-0.5 truncate text-[11px] text-slate-500">{alert.message}</p>
                    <p className="mt-1 text-[10px] text-slate-600">
                      {alert.device_name ?? "network"} · {formatAgo(alert.last_seen_at)}
                    </p>
                  </div>
                </Link>
              ))
            ) : (
              <div className="px-5 py-10 text-center">
                <StatusDot status="online" className="mx-auto mb-2" />
                <p className="text-xs text-slate-400">No open alerts</p>
                <p className="mt-1 text-[11px] text-slate-600">Everything within thresholds.</p>
              </div>
            )}
          </div>
          <div className="border-t border-line/60 px-5 py-3">
            <Link to="/troubleshoot" className="flex items-center gap-1.5 text-xs font-medium text-accent hover:underline">
              <Search className="h-3.5 w-3.5" /> Diagnose in Troubleshoot
            </Link>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="WAN SLA & congestion"
            subtitle="24h probe SLA and current upstream link utilization"
            actions={
              <Link to="/upstream" className="flex items-center gap-1 text-xs text-accent hover:underline">
                Upstream <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            }
          />
          <div className="space-y-3 px-5 py-4">
            {wanBreaches.length === 0 && hotLinks.length === 0 ? (
              <p className="flex items-center gap-2 text-xs text-emerald-300">
                <StatusDot status="online" /> All routers meet their 24h WAN SLA and upstream links are below warning utilization.
              </p>
            ) : (
              <>
                {wanBreaches.length ? (
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-[0.09em] text-rose-300">
                      SLA breach · 24h
                    </p>
                    <ul className="mt-1.5 space-y-1.5">
                      {wanBreaches.map(({ device, sla }) => (
                        <li key={device.id} className="flex items-center justify-between gap-2 text-xs">
                          <Link to={`/devices/${device.id}`} className="truncate text-slate-200 hover:text-accent">
                            {device.name}
                          </Link>
                          <span className="shrink-0 tabular-nums text-[11px] text-slate-500">
                            {pct(sla.availability_pct)} of {pct(sla.availability_target_pct, 1)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {hotLinks.length ? (
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-[0.09em] text-amber-300">
                      Links near or over purchased capacity
                    </p>
                    <ul className="mt-1.5 space-y-2">
                      {hotLinks.map(({ device, link }) => (
                        <li key={`${device.id}-${link.interface}`} className="flex items-start justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <p className="truncate text-slate-300">
                              {device.name} · <span className="font-mono text-[11px]">{link.interface}</span>
                            </p>
                            <p className="mt-0.5 line-clamp-2 text-[10px] leading-relaxed text-slate-500">
                              <span className={link.diagnosis?.side === "upstream" ? "text-amber-300" : "text-rose-300"}>
                                {link.diagnosis?.side === "upstream" ? "Upstream issue" : "Our issue"}
                              </span>
                              {link.diagnosis?.actions?.[0] ? ` · ${link.diagnosis.actions[0]}` : ""}
                            </p>
                          </div>
                          <span className="flex shrink-0 flex-col items-end gap-1">
                            <Badge tone={wanUtilTone(link)}>{link.utilization_pct?.toFixed(0)}%</Badge>
                            <span className="text-[10px] text-slate-500">peak {pct(link.peak_24h_pct, 0)}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </Card>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card>
          <CardHeader title="Top talkers" subtitle="Current interface rates" />
          <div className="divide-y divide-line/40">
            {data.top_talkers.length ? (
              data.top_talkers.map((talker) => (
                <button
                  key={`${talker.device_id}-${talker.interface}`}
                  onClick={() => navigate(`/devices/${talker.device_id}`)}
                  className="flex w-full items-center gap-3 px-5 py-2.5 text-left transition hover:bg-panel2/70"
                >
                  <Radio className={`h-3.5 w-3.5 ${talker.running ? "text-emerald-400" : "text-slate-600"}`} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-slate-200">{talker.interface}</p>
                    <p className="truncate text-[11px] text-slate-500">{talker.device_name}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] font-mono text-accent">{formatBps(talker.rx_bps)}</p>
                    <p className="text-[11px] font-mono text-slate-500">{formatBps(talker.tx_bps)}</p>
                  </div>
                </button>
              ))
            ) : (
              <p className="px-5 py-6 text-center text-xs text-slate-500">No interface rates yet.</p>
            )}
          </div>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader
            title="Sites"
            subtitle="Health across your managed locations"
            actions={
              <Link to="/sites" className="flex items-center gap-1 text-xs text-accent hover:underline">
                Manage sites <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            }
          />
          <div className="grid gap-3 p-4 sm:grid-cols-2">
            {data.sites.length ? (
              data.sites.map((site) => (
                <Link
                  key={site.id}
                  to="/sites"
                  className="rounded-md border border-line bg-panel2 p-3.5 transition hover:border-accent/30 hover:bg-panel"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-sm font-medium text-slate-200">{site.name}</p>
                      <p className="text-[11px] text-slate-500">{site.location || site.code || "—"}</p>
                    </div>
                    {site.open_alerts ? (
                      <Badge tone="warning">{site.open_alerts}</Badge>
                    ) : (
                      <Badge tone="success">healthy</Badge>
                    )}
                  </div>
                  <div className="mt-4 flex items-center justify-between text-xs">
                    <div>
                      <p className="text-[10px] uppercase tracking-wide text-slate-600">Online</p>
                      <p className="font-mono text-slate-300">
                        {site.online_count}/{site.device_count}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wide text-slate-600">Offline</p>
                      <p className="font-mono text-slate-300">{site.offline_count}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] uppercase tracking-wide text-slate-600">Alerts</p>
                      <p className="font-mono text-slate-300">{site.open_alerts}</p>
                    </div>
                  </div>
                </Link>
              ))
            ) : (
              <div className="col-span-full py-8 text-center text-xs text-slate-500">
                No sites yet.{" "}
                <Link to="/sites" className="text-accent hover:underline">
                  Create your first site
                </Link>
                .
              </div>
            )}
          </div>
        </Card>
      </div>

      <p className="pb-2 text-center text-[11px] text-slate-600">
        Last collected {formatAgo(data.generated_at)} · auto-refresh every 15s
      </p>
    </div>
  );
}
