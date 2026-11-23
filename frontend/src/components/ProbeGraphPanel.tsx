import { useQuery } from "@tanstack/react-query";
import { Activity, X } from "lucide-react";
import { api } from "../lib/api";
import { ChartLegend, UpstreamLatencyChart, UpstreamPacketChart } from "./charts";
import {
  TrafficRangePicker,
  rangeLabel,
  trafficWindowHint,
  trafficWindowParams,
  type TrafficWindow,
} from "./InterfaceTrafficSection";
import { Badge, ErrorMessage, IconButton } from "./ui";

const countFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

function formatPct(value: number | null | undefined) {
  return value == null ? "—" : `${value.toFixed(1)}%`;
}

function formatMs(value: number | null | undefined) {
  return value == null ? "—" : `${value.toFixed(1)} ms`;
}

function bucketLabel(seconds: number) {
  if (seconds < 60) return `${seconds}s buckets`;
  if (seconds % 3600 === 0) return `${seconds / 3600}h buckets`;
  return `${Math.round(seconds / 60)}m buckets`;
}

export function ProbeGraphPanel({
  deviceId,
  target,
  label,
  selection,
  onSelectionChange,
  onRemove,
  lossWarningPct,
  lossCriticalPct,
  height = 140,
}: {
  deviceId: number;
  target: string;
  label?: string;
  selection: TrafficWindow;
  onSelectionChange?: (selection: TrafficWindow) => void;
  onRemove?: () => void;
  lossWarningPct?: number;
  lossCriticalPct?: number;
  height?: number;
}) {
  const params = trafficWindowParams(selection, 31);
  const query = useQuery({
    queryKey: ["upstream-history", deviceId, params],
    queryFn: () => api.devices.upstreamHistory(deviceId, params!),
    enabled: Boolean(params),
    refetchInterval: 60000,
  });

  const entry = query.data?.targets.find((item) => item.target === target);
  const hasSamples = Boolean(entry && entry.buckets.some((bucket) => bucket.samples > 0));
  const lossClass =
    entry?.loss_pct == null
      ? "text-slate-400"
      : entry.loss_pct >= (lossCriticalPct ?? 50)
        ? "text-rose-300"
        : entry.loss_pct >= (lossWarningPct ?? 20)
          ? "text-amber-300"
          : "text-emerald-300";

  return (
    <div className="rounded-lg border border-line bg-panel2/30">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/60 px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate font-mono text-sm font-semibold text-slate-100">{target}</p>
            <Badge tone="info">ping</Badge>
            {label && label !== target ? (
              <span className="rounded border border-line bg-panel px-1.5 py-0.5 text-[10px] text-slate-500">
                {label}
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 truncate text-[11px] text-slate-500">
            Probe history
            {entry?.interface ? ` · via ${entry.interface}` : ""} · {rangeLabel(selection)}
            {query.data ? ` · ${bucketLabel(query.data.bucket_seconds)}` : ""}
          </p>
        </div>
        {onSelectionChange || onRemove ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {onSelectionChange ? <TrafficRangePicker value={selection} onChange={onSelectionChange} /> : null}
            {onRemove ? (
              <IconButton label={`Remove ping graph for ${target}`} className="h-7 w-7" onClick={onRemove}>
                <X className="h-3.5 w-3.5" />
              </IconButton>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="px-4 pb-4 pt-3">
        {!params ? (
          <p className="rounded-md border border-dashed border-amber-500/40 px-4 py-6 text-center text-[11px] text-amber-300">
            {trafficWindowHint(selection, 31) || "Choose a valid custom range."}
          </p>
        ) : query.isLoading ? (
          <p className="py-8 text-center text-xs text-slate-500">Loading probe history…</p>
        ) : query.isError ? (
          <ErrorMessage
            message={query.error instanceof Error ? query.error.message : "Could not load probe history."}
          />
        ) : hasSamples && entry ? (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
              <span>
                <span className="font-mono text-slate-300">{formatMs(entry.avg_rtt_ms)}</span> normal
              </span>
              <span>
                <span className="font-mono text-slate-300">{formatMs(entry.peak_rtt_ms)}</span> peak
              </span>
              <span>
                <span className={`font-mono ${lossClass}`}>{formatPct(entry.loss_pct)}</span> loss
              </span>
              <span>
                <span className="font-mono text-slate-300">{countFormatter.format(entry.samples)}</span> probe
                {entry.samples === 1 ? "" : "s"}
              </span>
            </div>
            <div className="rounded border border-line/50 bg-panel/30 px-2 pb-1 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">Latency</p>
                <ChartLegend
                  items={[
                    { label: "Normal (avg)", color: "#1d4ed8" },
                    { label: "Peak", color: "#d97706" },
                  ]}
                />
              </div>
              <UpstreamLatencyChart data={entry.buckets} height={height} />
            </div>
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
              <UpstreamPacketChart data={entry.buckets} height={height} />
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-line px-4 py-8 text-center">
            <Activity className="h-4 w-4 text-slate-600" />
            <p className="mt-2 text-xs text-slate-400">No probes for {target} in {rangeLabel(selection)}.</p>
            <p className="mt-1 text-[10px] text-slate-500">
              {entry ? "The router sent no probes here in this range." : "This target is no longer monitored."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
