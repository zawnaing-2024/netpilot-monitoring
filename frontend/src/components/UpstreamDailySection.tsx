import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type InterfaceInfo } from "../lib/api";
import {
  ChartLegend,
  OpticsChart,
  UpstreamLatencyChart,
  UpstreamPacketChart,
} from "./charts";
import {
  DEFAULT_TRAFFIC_WINDOW,
  InterfaceTrafficPanel,
  type TrafficWindow,
} from "./InterfaceTrafficSection";
import { Field, InfoMessage, Input } from "./ui";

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

function Stat({
  label,
  value,
  hint,
  valueClass,
}: {
  label: string;
  value: string;
  hint?: string;
  valueClass?: string;
}) {
  return (
    <div className="rounded-md border border-line/60 bg-panel2/30 px-3 py-2.5">
      <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">{label}</p>
      <p className={`mt-1 font-mono text-sm ${valueClass ?? "text-slate-200"}`}>{value}</p>
      {hint ? <p className="mt-0.5 text-[10px] text-slate-500">{hint}</p> : null}
    </div>
  );
}

export function UpstreamDailySection({
  deviceId,
  interfaces,
  effectiveInterface,
  lossWarningPct = 20,
  lossCriticalPct = 50,
  className,
}: {
  deviceId: number;
  interfaces: InterfaceInfo[];
  effectiveInterface: string;
  lossWarningPct?: number;
  lossCriticalPct?: number;
  className?: string;
}) {
  const [day, setDay] = useState(() => dateInputValue());
  const [trafficWindow, setTrafficWindow] = useState<TrafficWindow>(DEFAULT_TRAFFIC_WINDOW);
  const todayValue = dateInputValue();
  const minDay = dateInputValue(new Date(Date.now() - 29 * 86400000));
  const bounds = useMemo(() => dayBounds(day), [day]);
  const isToday = day === todayValue;
  const hasOptics = Boolean(
    interfaces.find((iface) => iface.name === effectiveInterface)?.sfp_present
  );

  const dailyQuery = useQuery({
    queryKey: ["upstream-daily", deviceId, bounds.start, bounds.end],
    queryFn: () => api.devices.upstreamDaily(deviceId, bounds.start, bounds.end),
    enabled: Number.isFinite(deviceId) && deviceId > 0,
    refetchInterval: isToday ? 60000 : false,
  });
  const opticsQuery = useQuery({
    queryKey: ["upstream-day-optics", deviceId, effectiveInterface, bounds.start, bounds.end],
    queryFn: () => api.devices.opticsSeries(deviceId, effectiveInterface, "day", bounds),
    enabled: Boolean(effectiveInterface) && hasOptics,
    refetchInterval: isToday ? 60000 : false,
  });

  const daily = dailyQuery.data;
  const totals = daily?.totals;
  const dayLabel = new Date(`${day}T00:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const lossClass =
    totals?.loss_pct == null
      ? "text-slate-400"
      : totals.loss_pct >= lossCriticalPct
        ? "text-rose-300"
        : totals.loss_pct >= lossWarningPct
          ? "text-amber-300"
          : "text-emerald-300";
  const opticsPoints = opticsQuery.data ?? [];

  return (
    <div className={className}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-500">Daily performance</p>
          <p className="mt-1 text-xs text-slate-500">{dayLabel} · 00:00–23:59 · probes run from the router</p>
        </div>
        <Field label="Day" className="w-40">
          <Input
            type="date"
            value={day}
            min={minDay}
            max={todayValue}
            onChange={(event) => setDay(event.target.value || todayValue)}
            className="py-1.5 text-xs"
          />
        </Field>
      </div>

      {dailyQuery.isLoading ? (
        <p className="py-6 text-center text-xs text-slate-500">Loading daily statistics…</p>
      ) : totals && totals.samples ? (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
            <Stat
              label="Packets sent"
              value={formatPackets(totals.sent)}
              hint={`${countFormatter.format(totals.samples)} probes`}
            />
            <Stat
              label="Packets received"
              value={formatPackets(totals.received)}
              hint={totals.received ? "replies from targets" : "no replies"}
            />
            <Stat
              label="Lost"
              value={formatPackets(totals.lost)}
              hint={`${totals.errors} probe error${totals.errors === 1 ? "" : "s"}`}
              valueClass={totals.lost ? "text-rose-300" : "text-emerald-300"}
            />
            <Stat label="Packet loss" value={formatPct(totals.loss_pct)} hint="day total" valueClass={lossClass} />
            <Stat label="Normal latency" value={formatMs(totals.avg_rtt_ms)} hint="received-weighted average" />
            <Stat
              label="Peak latency"
              value={formatMs(totals.peak_rtt_ms)}
              hint={totals.min_rtt_ms == null ? "highest sample" : `best ${formatMs(totals.min_rtt_ms)}`}
            />
          </div>

          <div className="mt-3">
            <div className="mb-2">
              <p className="text-xs font-semibold text-slate-300">Per-target performance</p>
              <p className="mt-0.5 text-[10px] text-slate-500">
                One card per DNS server and P2P/gateway — packets, loss and latency stay separated per target.
              </p>
            </div>
            <div className="grid gap-3 xl:grid-cols-2">
              {daily.targets.map((target) => (
                <div key={target.target} className="rounded-md border border-line/70 bg-panel2/20 px-3 py-3">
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
                    </p>
                  </div>
                  {target.buckets.some((bucket) => bucket.samples > 0) ? (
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
                        <UpstreamPacketChart data={target.buckets} height={170} />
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
                        <UpstreamLatencyChart data={target.buckets} height={160} />
                      </div>
                    </>
                  ) : (
                    <div className="flex h-[160px] items-center justify-center text-xs text-slate-500">
                      No samples for this target.
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {effectiveInterface ? (
            <div className="mt-3">
              <InterfaceTrafficPanel
                deviceId={deviceId}
                name={effectiveInterface}
                iface={interfaces.find((item) => item.name === effectiveInterface)}
                selection={trafficWindow}
                onSelectionChange={setTrafficWindow}
                isUpstream
              />
            </div>
          ) : null}

          {hasOptics ? (
            <div className="mt-3">
              <div className="rounded-md border border-line/70 bg-panel2/20 px-3 py-3">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-300">
                    Fiber power{effectiveInterface ? ` · ${effectiveInterface}` : ""}
                  </p>
                  <ChartLegend
                    items={[
                      { label: "Rx", color: "#1d4ed8" },
                      { label: "Tx", color: "#0f766e" },
                    ]}
                  />
                </div>
                {opticsPoints.length ? (
                  <OpticsChart data={opticsPoints} range="day" height={200} />
                ) : (
                  <div className="flex h-[200px] items-center justify-center text-xs text-slate-500">
                    No optical samples for this day.
                  </div>
                )}
              </div>
            </div>
          ) : null}

          <div className="mt-3 overflow-hidden rounded-md border border-line/60">
            <div className="flex items-center justify-between border-b border-line/50 bg-panel2/30 px-3 py-2">
              <p className="text-[11px] font-semibold text-slate-300">Per-target totals</p>
              <span className="text-[10px] text-slate-500">combined totals are shown above</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="text-[9px] uppercase tracking-[0.08em] text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Target</th>
                    <th className="px-3 py-2 text-right font-medium">Sent</th>
                    <th className="px-3 py-2 text-right font-medium">Received</th>
                    <th className="px-3 py-2 text-right font-medium">Lost</th>
                    <th className="px-3 py-2 text-right font-medium">Loss</th>
                    <th className="px-3 py-2 text-right font-medium">Normal</th>
                    <th className="px-3 py-2 text-right font-medium">Peak</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/40 text-slate-300">
                  {daily.targets.map((target) => (
                    <tr key={target.target}>
                      <td className="px-3 py-2">
                        <span className="font-mono text-slate-200">{target.target}</span>
                        <span className="ml-2 text-[10px] text-slate-500">{target.label}</span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{formatPackets(target.sent)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatPackets(target.received)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatPackets(target.lost)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatPct(target.loss_pct)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatMs(target.avg_rtt_ms)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatMs(target.peak_rtt_ms)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <InfoMessage
          message={`No upstream probes were recorded for ${dayLabel}. Enable monitoring or pick another day.`}
        />
      )}
    </div>
  );
}
