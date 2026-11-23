import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import {
  Activity,
  AlertTriangle,
  ArrowDownUp,
  ArrowUpRight,
  Cable,
  ChartLine,
  Percent,
  RefreshCw,
  Route,
  Router,
  ShieldCheck,
  Timer,
} from "lucide-react";
import { api, type FleetUpstreamDevice, type UpstreamLink } from "../lib/api";
import { formatAgo } from "../lib/format";
import {
  ChartLegend,
  FLEET_COLORS,
  FleetCompareChart,
  UpstreamLatencyChart,
  UpstreamPacketChart,
} from "../components/charts";
import { NatRulesTable } from "../components/NatRulesTable";
import {
  DEFAULT_TRAFFIC_WINDOW,
  InterfaceTrafficList,
  InterfaceTrafficModal,
  InterfaceTrafficPanel,
  type TrafficWindow,
} from "../components/InterfaceTrafficSection";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorMessage,
  Field,
  InfoMessage,
  Input,
  LinkButton,
  LoadingBlock,
  PageHeader,
  Select,
  StatCard,
  StatusDot,
} from "../components/ui";

type SortKey = "name" | "sent" | "lost" | "loss_pct" | "avg_rtt_ms" | "peak_rtt_ms" | "samples";
type Sort = { key: SortKey; dir: "asc" | "desc" };

function dateInputValue(date = new Date()) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function dayBounds(value: string) {
  const start = new Date(`${value}T00:00:00`);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start: start.toISOString(), end: end.toISOString() };
}

function dayLabel(value: string) {
  return new Date(`${value}T00:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatPct(value: number | null | undefined) {
  return value == null ? "—" : `${value.toFixed(1)}%`;
}

function formatMs(value: number | null | undefined) {
  return value == null ? "—" : `${value.toFixed(1)} ms`;
}

const countFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const compactCountFormatter = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });

function formatPackets(value: number | null | undefined) {
  if (value == null) return "—";
  return value >= 10000 ? compactCountFormatter.format(value) : countFormatter.format(value);
}

function lossClass(device: FleetUpstreamDevice, value: number | null) {
  if (value == null) return "text-slate-500";
  if (value >= device.loss_critical_pct) return "text-rose-300";
  if (value >= device.loss_warning_pct) return "text-amber-300";
  return "text-emerald-300";
}

function latencyClass(device: FleetUpstreamDevice, value: number | null) {
  if (value == null) return "text-slate-500";
  if (value >= device.latency_critical_ms) return "text-rose-300";
  if (value >= device.latency_warning_ms) return "text-amber-300";
  return "text-slate-200";
}

function slaTone(state: string | undefined): "success" | "danger" | "muted" {
  if (state === "meets") return "success";
  if (state === "breach") return "danger";
  return "muted";
}

function slaLabel(state: string | undefined) {
  if (state === "meets") return "SLA met";
  if (state === "breach") return "SLA breach";
  return "SLA —";
}

function utilTone(link: UpstreamLink): "success" | "warning" | "danger" {
  if (link.utilization_pct != null && link.utilization_pct >= link.critical_pct) return "danger";
  if (link.utilization_pct != null && link.utilization_pct >= link.warning_pct) return "warning";
  return "success";
}

function sortValue(device: FleetUpstreamDevice, key: SortKey): string | number | null {
  if (key === "name") return device.name.toLowerCase();
  return device[key];
}

function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  className,
}: {
  label: string;
  sortKey: SortKey;
  sort: Sort;
  onSort: (key: SortKey) => void;
  className?: string;
}) {
  const active = sort.key === sortKey;
  return (
    <th className={clsx("px-4 py-2 font-medium", className)}>
      <button
        onClick={() => onSort(sortKey)}
        className={clsx(
          "inline-flex items-center gap-1 uppercase tracking-[0.08em] transition",
          active ? "text-slate-300" : "text-slate-500 hover:text-slate-300"
        )}
      >
        {label}
        <ArrowDownUp className={clsx("h-3 w-3", active ? "text-accent" : "text-slate-600")} />
      </button>
    </th>
  );
}

function FleetRouterUpstreamBlock({
  device,
  trafficWindow,
  onTrafficWindowChange,
}: {
  device: FleetUpstreamDevice;
  trafficWindow: TrafficWindow;
  onTrafficWindowChange: (window: TrafficWindow) => void;
}) {
  const upstreamQuery = useQuery({
    queryKey: ["device-upstream", device.device_id],
    queryFn: () => api.devices.upstream(device.device_id),
    refetchInterval: 60000,
  });
  const effectiveInterface =
    upstreamQuery.data?.effective_interface ||
    (device.interface && device.interface.toLowerCase() !== "auto" ? device.interface : "");
  const targetDeviceQuery = useQuery({
    queryKey: ["device", device.device_id],
    queryFn: () => api.devices.get(device.device_id),
    enabled: Boolean(effectiveInterface),
    refetchInterval: 60000,
  });
  const upstreamInterfaceInfo = targetDeviceQuery.data?.interfaces?.find(
    (item) => item.name === effectiveInterface
  );
  const link = upstreamQuery.data?.link;
  const wanCount = (upstreamQuery.data?.links ?? []).filter((item) => item.monitored !== false).length;

  return (
    <div className="rounded-lg border border-line/60 bg-panel2/10">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/40 px-4 py-3">
        <div className="min-w-0">
          <Link
            to={`/devices/${device.device_id}/dashboard`}
            className="text-sm font-semibold text-slate-100 transition hover:text-accent"
          >
            {device.name}
          </Link>
          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
            <StatusDot status={device.status} />
            {device.site_name ?? "—"}
            <span className="font-mono text-slate-400">
              {effectiveInterface || device.interface || "auto"}
            </span>
            {device.optical ? <Badge tone="info">SFP</Badge> : null}
            {device.sla ? <Badge tone={slaTone(device.sla.state)}>{slaLabel(device.sla.state)}</Badge> : null}
            {link?.utilization_pct != null ? (
              <Badge tone={utilTone(link)}>{link.utilization_pct.toFixed(0)}% link util</Badge>
            ) : null}
            {wanCount > 1 ? <Badge tone="muted">{wanCount} WANs</Badge> : null}
            {link && link.utilization_pct == null ? (
              <Badge tone="muted">set purchased capacity</Badge>
            ) : null}
            {link?.over_capacity ? <Badge tone="danger">over purchased plan</Badge> : null}
            {link?.diagnosis && link.diagnosis.side === "upstream" ? <Badge tone="warning">upstream issue</Badge> : null}
            {link?.diagnosis && link.diagnosis.side === "ours" && !link.over_capacity ? (
              <Badge tone="muted">our issue</Badge>
            ) : null}
            {!device.enabled ? <Badge tone="muted">off</Badge> : null}
          </p>
        </div>
        <p className="text-right text-[10px] leading-relaxed text-slate-500">
          <span className={clsx("font-mono", latencyClass(device, device.avg_rtt_ms))}>
            {formatMs(device.avg_rtt_ms)}
          </span>{" "}
          normal · <span className="font-mono text-slate-300">{formatMs(device.peak_rtt_ms)}</span> peak
          <br />
          <span className={clsx("font-mono", lossClass(device, device.loss_pct))}>
            {formatPct(device.loss_pct)}
          </span>{" "}
          loss · {countFormatter.format(device.samples)} probes
          <br />
          SLA <span className="font-mono text-slate-300">{formatPct(device.sla?.availability_pct)}</span> available ·
          target {formatPct(device.sla?.availability_target_pct)}
          {link?.peak_24h_pct != null ? (
            <>
              <br />
              peak util <span className="font-mono text-slate-300">{link.peak_24h_pct.toFixed(0)}%</span> · warn{" "}
              {link.warning_pct}% / crit {link.critical_pct}%
              {link.purchased_mbps ? ` · purchased ${link.purchased_mbps} Mbps` : ""}
            </>
          ) : null}
        </p>
      </div>

      <div className="grid gap-3 px-4 pt-3 xl:grid-cols-2">
        {device.target_breakdown.map((target) => {
          const hasSamples = target.buckets.some((bucket) => bucket.samples > 0);
          return (
            <div key={target.target} className="rounded-md border border-line/60 bg-panel/20 px-3 py-3">
              <div className="mb-1 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-slate-300">
                    {target.label || target.kind}
                  </p>
                  <p className="truncate font-mono text-[10px] text-slate-500">{target.target}</p>
                </div>
                <p className="shrink-0 text-right text-[10px] leading-relaxed text-slate-500">
                  <span className="font-mono text-slate-300">{formatMs(target.avg_rtt_ms)}</span> normal ·{" "}
                  <span className="font-mono text-slate-300">{formatMs(target.peak_rtt_ms)}</span> peak
                  <br />
                  {formatPct(target.loss_pct)} loss · {target.samples} probe{target.samples === 1 ? "" : "s"}
                  <br />
                  <Badge tone={slaTone(target.sla?.state)}>{slaLabel(target.sla?.state)}</Badge>{" "}
                  <span className="font-mono">{formatPct(target.sla?.availability_pct)}</span> avail
                </p>
              </div>
              {hasSamples ? (
                <>
                  <div className="mt-2 rounded border border-line/50 bg-panel/30 px-2 pb-1 pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                        Packets &amp; loss
                      </p>
                      <ChartLegend
                        items={[
                          { label: "Sent", color: "#1d4ed8" },
                          { label: "Received", color: "#0f766e" },
                          { label: "Loss", color: "#ef4444" },
                        ]}
                      />
                    </div>
                    <UpstreamPacketChart data={target.buckets} height={150} />
                  </div>
                  <div className="mt-2 rounded border border-line/50 bg-panel/30 px-2 pb-1 pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                        Latency
                      </p>
                      <ChartLegend
                        items={[
                          { label: "Normal (avg)", color: "#1d4ed8" },
                          { label: "Peak", color: "#d97706" },
                        ]}
                      />
                    </div>
                    <UpstreamLatencyChart data={target.buckets} height={140} />
                  </div>
                </>
              ) : (
                <div className="flex h-[140px] items-center justify-center text-xs text-slate-500">
                  No samples for this target.
                </div>
              )}
            </div>
          );
        })}
      </div>

      {effectiveInterface ? (
        <div className="px-4 pb-4 pt-3">
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
            Upstream traffic · {effectiveInterface}
          </p>
          <InterfaceTrafficPanel
            deviceId={device.device_id}
            name={effectiveInterface}
            iface={upstreamInterfaceInfo}
            selection={trafficWindow}
            onSelectionChange={onTrafficWindowChange}
            isUpstream
          />
        </div>
      ) : null}
    </div>
  );
}

export default function UpstreamPage() {
  const [day, setDay] = useState(() => dateInputValue());
  const [siteFilter, setSiteFilter] = useState("");
  const [sort, setSort] = useState<Sort>({ key: "loss_pct", dir: "desc" });
  const [natDeviceId, setNatDeviceId] = useState<number | null>(null);
  const [interfaceDeviceId, setInterfaceDeviceId] = useState<number | null>(null);
  const [rowGraph, setRowGraph] = useState<{ deviceId: number; iface: string } | null>(null);
  const [trafficWindow, setTrafficWindow] = useState<TrafficWindow>(DEFAULT_TRAFFIC_WINDOW);
  const todayValue = dateInputValue();
  const minDay = dateInputValue(new Date(Date.now() - 29 * 86400000));
  const bounds = useMemo(() => dayBounds(day), [day]);
  const isToday = day === todayValue;

  const sitesQuery = useQuery({ queryKey: ["sites"], queryFn: api.sites.list });
  const fleetQuery = useQuery({
    queryKey: ["upstream-fleet-daily", siteFilter, bounds.start, bounds.end],
    queryFn: () =>
      api.devices.fleetUpstreamDaily(bounds.start, bounds.end, siteFilter ? Number(siteFilter) : undefined),
    refetchInterval: isToday ? 60000 : false,
  });
  const networkQuery = useQuery({
    queryKey: ["fleet-network-overview", siteFilter],
    queryFn: () => api.devices.networkOverview(siteFilter ? Number(siteFilter) : undefined),
    refetchInterval: 60000,
  });

  const fleet = fleetQuery.data;
  const totals = fleet?.totals;
  const devices = fleet?.devices ?? [];
  const reporting = devices.filter((device) => device.samples > 0);
  const worst = reporting.reduce<FleetUpstreamDevice | null>(
    (current, device) => (current == null || (device.loss_pct ?? 0) > (current.loss_pct ?? 0) ? device : current),
    null
  );

  const onSort = (key: SortKey) => {
    setSort((current) =>
      current.key === key
        ? { key, dir: current.dir === "desc" ? "asc" : "desc" }
        : { key, dir: key === "name" ? "asc" : "desc" }
    );
  };

  const sortedDevices = useMemo(() => {
    return [...devices].sort((a, b) => {
      const left = sortValue(a, sort.key);
      const right = sortValue(b, sort.key);
      if (left == null && right == null) return a.name.localeCompare(b.name);
      if (left == null) return 1;
      if (right == null) return -1;
      const cmp = typeof left === "string" ? left.localeCompare(String(right)) : left - Number(right);
      return sort.dir === "asc" ? cmp : -cmp;
    });
  }, [devices, sort]);

  const chartDevices = useMemo(
    () => reporting.slice().sort((a, b) => a.name.localeCompare(b.name)),
    [reporting]
  );
  const targetRows = chartDevices.flatMap((device) =>
    device.target_breakdown.map((target) => ({ device, target }))
  );
  const network = networkQuery.data;
  const networkByDevice = useMemo(
    () => new Map((network?.devices ?? []).map((entry) => [entry.device_id, entry])),
    [network]
  );
  const natDevice = devices.find((device) => device.device_id === natDeviceId) ?? sortedDevices[0];
  const natQuery = useQuery({
    queryKey: ["device-nat", natDevice?.device_id],
    queryFn: () => api.devices.nat(natDevice!.device_id),
    enabled: Boolean(natDevice),
    refetchInterval: 60000,
  });
  const interfaceDevice = devices.find((device) => device.device_id === interfaceDeviceId) ?? sortedDevices[0];
  const interfacesQuery = useQuery({
    queryKey: ["device", interfaceDevice?.device_id],
    queryFn: () => api.devices.get(interfaceDevice!.device_id),
    enabled: Boolean(interfaceDevice),
    refetchInterval: 60000,
  });
  const rowGraphQuery = useQuery({
    queryKey: ["device", rowGraph?.deviceId],
    queryFn: () => api.devices.get(rowGraph!.deviceId),
    enabled: Boolean(rowGraph),
  });
  const rowGraphInterface =
    rowGraphQuery.data?.interfaces?.find((item) => item.name === rowGraph?.iface) ?? null;
  const series = chartDevices.map((device, index) => ({
    key: `d${device.device_id}`,
    label: device.name,
    color: FLEET_COLORS[index % FLEET_COLORS.length],
  }));
  const chartRows = (field: "loss_pct" | "avg_rtt_ms") => {
    const buckets = chartDevices[0]?.buckets ?? [];
    return buckets.map((bucket, index) => {
      const row: Record<string, string | number | null> = { ts: bucket.ts };
      for (const device of chartDevices) {
        row[`d${device.device_id}`] = device.buckets[index]?.[field] ?? null;
      }
      return row;
    });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Upstream"
        title="Upstream health"
        description="Compare packet loss and latency across every router's upstream link for a single day, 00:00–23:59."
        actions={
          <>
            <Field label="Site" className="w-40">
              <Select value={siteFilter} onChange={(event) => setSiteFilter(event.target.value)}>
                <option value="">All sites</option>
                {(sitesQuery.data ?? []).map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Day" className="w-40">
              <Input
                type="date"
                value={day}
                min={minDay}
                max={todayValue}
                onChange={(event) => setDay(event.target.value || todayValue)}
              />
            </Field>
            <Button
              variant="ghost"
              onClick={() => {
                fleetQuery.refetch();
                networkQuery.refetch();
                natQuery.refetch();
              }}
              loading={fleetQuery.isFetching}
            >
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
          </>
        }
      />

      {fleetQuery.isLoading ? <LoadingBlock label="Loading fleet upstream statistics…" /> : null}
      {fleetQuery.isError ? (
        <ErrorMessage
          message={fleetQuery.error instanceof Error ? fleetQuery.error.message : "Unable to load fleet upstream statistics"}
        />
      ) : null}

      {fleet ? (
        <>
          <p className="text-xs text-slate-500">
            {dayLabel(day)} · 00:00–23:59 · generated {formatAgo(fleet.generated_at)}
          </p>

          {devices.length === 0 ? (
            <Card>
              <EmptyState
                icon={Router}
                title="No routers in scope"
                description="Add a device to a site to start collecting upstream probes."
                action={
                  <LinkButton to="/devices">
                    <Router className="h-4 w-4" /> Go to devices
                  </LinkButton>
                }
              />
            </Card>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                <StatCard
                  label="Fleet packet loss"
                  value={formatPct(totals?.loss_pct)}
                  hint={`${formatPackets(totals?.lost)} of ${formatPackets(totals?.sent)} packets lost`}
                  icon={Percent}
                  tone={
                    totals?.loss_pct == null ? "default" : totals.loss_pct > 0 ? "danger" : "success"
                  }
                />
                <StatCard
                  label="Routers reporting"
                  value={`${reporting.length}/${devices.length}`}
                  hint={`${countFormatter.format(totals?.samples ?? 0)} probes · ${totals?.errors ?? 0} errors`}
                  icon={Router}
                  tone={reporting.length < devices.length ? "warning" : "success"}
                />
                <StatCard
                  label="Highest loss"
                  value={formatPct(worst?.loss_pct)}
                  hint={worst ? worst.name : "no probes for this day"}
                  icon={AlertTriangle}
                  tone={worst && (worst.loss_pct ?? 0) > 0 ? "danger" : "default"}
                />
                <StatCard
                  label="Fleet normal latency"
                  value={formatMs(totals?.avg_rtt_ms)}
                  hint="received-weighted average"
                  icon={Activity}
                  tone="info"
                />
                <StatCard
                  label="Fleet peak latency"
                  value={formatMs(totals?.peak_rtt_ms)}
                  hint={totals?.min_rtt_ms == null ? "highest sample" : `best ${formatMs(totals.min_rtt_ms)}`}
                  icon={Timer}
                />
              </div>

              {totals?.samples ? (
                <div className="grid gap-3 xl:grid-cols-2">
                  <Card>
                    <CardHeader
                      title="Packet loss by router"
                      subtitle="Hourly loss % · routers without samples are omitted"
                      actions={<ChartLegend items={series} />}
                    />
                    <div className="px-4 pb-4 pt-2">
                      <FleetCompareChart data={chartRows("loss_pct")} series={series} unit="pct" />
                    </div>
                  </Card>
                  <Card>
                    <CardHeader
                      title="Latency by router"
                      subtitle="Hourly normal (average) RTT in milliseconds"
                      actions={<ChartLegend items={series} />}
                    />
                    <div className="px-4 pb-4 pt-2">
                      <FleetCompareChart data={chartRows("avg_rtt_ms")} series={series} unit="ms" />
                    </div>
                  </Card>
                </div>
              ) : (
                <InfoMessage
                  message={`No upstream probes were recorded on ${dayLabel(day)} in this scope. Enable monitoring on the routers or pick another day.`}
                />
              )}

              <Card>
                <CardHeader
                  title="Packets, loss & latency per target"
                  subtitle="One block per router — every DNS server and P2P/gateway keeps its own packet, loss and latency history, with that router's upstream link traffic below."
                />
                {chartDevices.length ? (
                  <div className="space-y-3 px-4 pb-4 pt-2">
                    {chartDevices.map((device) => (
                      <FleetRouterUpstreamBlock
                        key={device.device_id}
                        device={device}
                        trafficWindow={trafficWindow}
                        onTrafficWindowChange={setTrafficWindow}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="px-4 pb-4 pt-2">
                    <InfoMessage message="No per-target probes were recorded for this day." />
                  </div>
                )}
              </Card>

              <Card>
                <CardHeader
                  title="Per-target totals"
                  subtitle={`${targetRows.length} router × target pair(s) · loss and latency stay separated per target`}
                />
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line/50 bg-panel2/30 text-[9px] uppercase tracking-[0.08em] text-slate-500">
                      <tr>
                        <th className="px-4 py-2 font-medium">Router</th>
                        <th className="px-4 py-2 font-medium">Target</th>
                        <th className="px-4 py-2 text-right font-medium">Sent</th>
                        <th className="px-4 py-2 text-right font-medium">Received</th>
                        <th className="px-4 py-2 text-right font-medium">Lost</th>
                        <th className="px-4 py-2 text-right font-medium">Loss</th>
                        <th className="px-4 py-2 text-right font-medium">Normal</th>
                        <th className="px-4 py-2 text-right font-medium">Peak</th>
                        <th className="px-4 py-2 text-right font-medium">SLA</th>
                        <th className="px-4 py-2 text-right font-medium">Probes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/40 text-slate-300">
                      {targetRows.map(({ device, target }) => (
                        <tr key={`${device.device_id}-${target.target}`}>
                          <td className="px-4 py-2">
                            <Link
                              to={`/devices/${device.device_id}/dashboard`}
                              className="font-medium text-slate-200 hover:text-accent"
                            >
                              {device.name}
                            </Link>
                          </td>
                          <td className="px-4 py-2">
                            <span className="font-mono text-slate-200">{target.target}</span>
                            <span className="ml-2 text-[10px] text-slate-500">
                              {target.label || target.kind}
                            </span>
                          </td>
                          <td className="px-4 py-2 text-right font-mono">{formatPackets(target.sent)}</td>
                          <td className="px-4 py-2 text-right font-mono">{formatPackets(target.received)}</td>
                          <td className="px-4 py-2 text-right font-mono">{formatPackets(target.lost)}</td>
                          <td className={clsx("px-4 py-2 text-right font-mono", lossClass(device, target.loss_pct))}>
                            {formatPct(target.loss_pct)}
                          </td>
                          <td className={clsx("px-4 py-2 text-right font-mono", latencyClass(device, target.avg_rtt_ms))}>
                            {formatMs(target.avg_rtt_ms)}
                          </td>
                          <td className="px-4 py-2 text-right font-mono">{formatMs(target.peak_rtt_ms)}</td>
                          <td className="px-4 py-2 text-right">
                            <Badge tone={slaTone(target.sla?.state)}>{slaLabel(target.sla?.state)}</Badge>
                            <span className="ml-1.5 font-mono text-[10px] text-slate-500">
                              {formatPct(target.sla?.availability_pct)}
                            </span>
                          </td>
                          <td className="px-4 py-2 text-right font-mono">{countFormatter.format(target.samples)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>

              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <StatCard
                  label="NAT rules"
                  value={network ? countFormatter.format(network.totals.nat_rules) : "—"}
                  hint={
                    network
                      ? `${network.totals.nat_enabled} enabled · ${Object.entries(network.totals.nat_actions)
                          .map(([action, count]) => `${action} ${count}`)
                          .join(" · ") || "no actions"}`
                      : "collecting NAT tables from routers"
                  }
                  icon={ShieldCheck}
                  tone={network?.totals.nat_rules ? "info" : "default"}
                />
                <StatCard
                  label="Routing table"
                  value={network ? countFormatter.format(network.totals.routes) : "—"}
                  hint={
                    network
                      ? `${network.totals.routes_active} active · ${Object.entries(network.totals.route_protocols)
                          .map(([protocol, count]) => `${protocol} ${count}`)
                          .join(" · ") || "no routes"}`
                      : "syncing route summaries"
                  }
                  icon={Route}
                />
                <StatCard
                  label="Interfaces up"
                  value={network ? `${network.totals.interfaces_up}/${network.totals.interfaces}` : "—"}
                  hint={
                    network
                      ? `${network.totals.interfaces_down} down · ${network.totals.interfaces_fiber} fiber module${network.totals.interfaces_fiber === 1 ? "" : "s"}`
                      : "reading interface state"
                  }
                  icon={Cable}
                  tone={
                    network && network.totals.interfaces_down
                      ? "warning"
                      : network
                        ? "success"
                        : "default"
                  }
                />
              </div>

              <Card>
                <CardHeader
                  title="NAT table"
                  subtitle={
                    natQuery.data
                      ? `${natQuery.data.summary.total} rule(s) · ${natQuery.data.summary.enabled} enabled · ${natQuery.data.summary.actions.masquerade ?? 0} masquerade · synced ${formatAgo(natQuery.data.synced_at)}`
                      : "Firewall NAT rules collected from each router"
                  }
                  actions={
                    <Select
                      value={natDevice?.device_id ?? ""}
                      onChange={(event) => setNatDeviceId(Number(event.target.value))}
                      className="w-52 py-1.5 text-xs"
                    >
                      {sortedDevices.map((device) => (
                        <option key={device.device_id} value={device.device_id}>
                          {device.name}
                        </option>
                      ))}
                    </Select>
                  }
                />
                {natQuery.isLoading ? (
                  <p className="px-5 py-8 text-center text-xs text-slate-500">Loading NAT rules…</p>
                ) : natQuery.isError ? (
                  <div className="px-5 py-4">
                    <ErrorMessage
                      message={
                        natQuery.error instanceof Error ? natQuery.error.message : "Unable to load NAT rules"
                      }
                    />
                  </div>
                ) : (
                  <NatRulesTable rules={natQuery.data?.rules ?? []} />
                )}
              </Card>

              <Card>
                <CardHeader
                  title="Interface traffic"
                  subtitle="Browse any router's interfaces and open the same current/average/min/max traffic graph as its dashboard."
                  actions={
                    <Select
                      value={interfaceDevice?.device_id ?? ""}
                      onChange={(event) => setInterfaceDeviceId(Number(event.target.value))}
                      className="w-52 py-1.5 text-xs"
                      aria-label="Select router for interface traffic"
                    >
                      {sortedDevices.map((device) => (
                        <option key={device.device_id} value={device.device_id}>
                          {device.name}
                        </option>
                      ))}
                    </Select>
                  }
                />
                {interfacesQuery.isLoading ? (
                  <p className="px-5 py-8 text-center text-xs text-slate-500">Loading interfaces…</p>
                ) : interfacesQuery.isError ? (
                  <div className="px-5 py-4">
                    <ErrorMessage
                      message={
                        interfacesQuery.error instanceof Error
                          ? interfacesQuery.error.message
                          : "Unable to load interfaces"
                      }
                    />
                  </div>
                ) : (
                  <InterfaceTrafficList
                    className="px-5 pb-5 pt-3"
                    deviceId={interfaceDevice?.device_id ?? 0}
                    interfaces={interfacesQuery.data?.interfaces ?? []}
                    title="Interfaces"
                    subtitle={`${interfacesQuery.data?.interfaces?.length ?? 0} interface(s) · open the average/min/max graph for any link.`}
                  />
                )}
              </Card>

              <Card>
                <CardHeader
                  title="Routers"
                  subtitle={`${devices.length} router(s) · ${reporting.length} reporting · click a column to sort`}
                  actions={
                    <span className="text-[10px] text-slate-500">
                      loss and latency are colored against each router's thresholds
                    </span>
                  }
                />
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line/50 bg-panel2/30 text-[9px] uppercase tracking-[0.08em] text-slate-500">
                      <tr>
                        <SortHeader label="Router" sortKey="name" sort={sort} onSort={onSort} />
                        <th className="px-4 py-2 font-medium">Upstream</th>
                        <th className="px-4 py-2 text-right font-medium">NAT</th>
                        <th className="px-4 py-2 text-right font-medium">Routes</th>
                        <th className="px-4 py-2 text-right font-medium">Ifaces</th>
                        <SortHeader label="Sent" sortKey="sent" sort={sort} onSort={onSort} className="text-right" />
                        <th className="px-4 py-2 text-right font-medium">Received</th>
                        <SortHeader label="Lost" sortKey="lost" sort={sort} onSort={onSort} className="text-right" />
                        <SortHeader label="Loss" sortKey="loss_pct" sort={sort} onSort={onSort} className="text-right" />
                        <SortHeader label="Normal" sortKey="avg_rtt_ms" sort={sort} onSort={onSort} className="text-right" />
                        <SortHeader label="Peak" sortKey="peak_rtt_ms" sort={sort} onSort={onSort} className="text-right" />
                        <SortHeader label="Probes" sortKey="samples" sort={sort} onSort={onSort} className="text-right" />
                        <th className="px-4 py-2 text-right font-medium">Traffic</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/40 text-slate-300">
                      {sortedDevices.map((device) => {
                        const hasSamples = device.samples > 0;
                        const net = networkByDevice.get(device.device_id);
                        const upstreamIface =
                          device.interface && device.interface.toLowerCase() !== "auto"
                            ? device.interface
                            : "";
                        return (
                          <tr key={device.device_id} className="transition hover:bg-panel2/40">
                            <td className="px-4 py-2.5">
                              <Link
                                to={`/devices/${device.device_id}`}
                                className="group inline-flex items-center gap-1.5 font-medium text-slate-100 transition hover:text-accent"
                              >
                                {device.name}
                                <ArrowUpRight className="h-3 w-3 text-slate-600 transition group-hover:text-accent" />
                              </Link>
                              <p className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-500">
                                <StatusDot status={device.status} />
                                {device.site_name ?? "—"} · {device.status}
                              </p>
                            </td>
                            <td className="px-4 py-2.5">
                              <span className={device.interface ? "font-mono text-slate-200" : "text-slate-500"}>
                                {device.interface || "auto"}
                              </span>
                              {device.optical ? (
                                <Badge tone="info" className="ml-1.5">
                                  SFP
                                </Badge>
                              ) : null}
                              {!device.enabled ? (
                                <Badge tone="muted" className="ml-1.5">
                                  off
                                </Badge>
                              ) : null}
                              <p className="mt-0.5 text-[10px] text-slate-500">
                                {device.targets.length
                                  ? `${device.targets.length} target${device.targets.length === 1 ? "" : "s"}`
                                  : "no targets"}
                              </p>
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono text-slate-300">
                              {net ? countFormatter.format(net.nat.total) : "—"}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono text-slate-300">
                              {net ? countFormatter.format(net.routes.total ?? 0) : "—"}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono text-slate-300">
                              {net ? `${net.interfaces.up}/${net.interfaces.total}` : "—"}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono">
                              {hasSamples ? formatPackets(device.sent) : "—"}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono">
                              {hasSamples ? formatPackets(device.received) : "—"}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono">
                              {hasSamples ? formatPackets(device.lost) : "—"}
                            </td>
                            <td className={clsx("px-4 py-2.5 text-right font-mono", lossClass(device, hasSamples ? device.loss_pct : null))}>
                              {hasSamples ? formatPct(device.loss_pct) : "—"}
                            </td>
                            <td className={clsx("px-4 py-2.5 text-right font-mono", latencyClass(device, hasSamples ? device.avg_rtt_ms : null))}>
                              {hasSamples ? formatMs(device.avg_rtt_ms) : "—"}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono">
                              {hasSamples ? formatMs(device.peak_rtt_ms) : "—"}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono">
                              {hasSamples ? countFormatter.format(device.samples) : "—"}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              {upstreamIface ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setRowGraph({ deviceId: device.device_id, iface: upstreamIface })}
                                  aria-label={`Open ${upstreamIface} traffic graph for ${device.name}`}
                                >
                                  <ChartLine className="h-3.5 w-3.5" />
                                  Graph
                                </Button>
                              ) : (
                                <span className="text-[10px] text-slate-500">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            </>
          )}
        </>
      ) : null}
      <InterfaceTrafficModal
        deviceId={rowGraph?.deviceId ?? 0}
        iface={rowGraphInterface}
        interfaceName={rowGraph?.iface}
        onClose={() => setRowGraph(null)}
      />
    </div>
  );
}
