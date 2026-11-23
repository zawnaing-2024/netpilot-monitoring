import {
  Area,
  AreaChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatBps, formatBpsAxis, formatDateTime, formatTime } from "../lib/format";
import type { TrafficPoint, UpstreamDailyBucket } from "../lib/api";

export function ChartLegend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <span className="flex items-center gap-3 text-[11px] text-slate-500">
      {items.map((item) => (
        <span key={item.label} className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full" style={{ background: item.color }} />
          {item.label}
        </span>
      ))}
    </span>
  );
}

function TrafficTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-line bg-panel px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium text-slate-300">{formatTime(label)}</p>
      {payload.map((entry: any) => (
        <p key={entry.dataKey} className="flex items-center gap-2 text-slate-400">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: entry.color }} />
          <span className="capitalize">{entry.name}</span>
          <span className="ml-auto font-mono text-slate-200">{formatBps(entry.value)}</span>
        </p>
      ))}
    </div>
  );
}

export function TrafficChart({
  data,
  height = 240,
}: {
  data: { ts: string; rx_bps: number; tx_bps: number }[];
  height?: number;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#e8ebf0" strokeDasharray="3 6" vertical={false} />
        <XAxis
          dataKey="ts"
          tickFormatter={(value) => formatTime(value)}
          tickLine={false}
          axisLine={false}
          minTickGap={40}
        />
        <YAxis tickFormatter={(value) => formatBpsAxis(value)} tickLine={false} axisLine={false} width={44} />
        <Tooltip content={<TrafficTooltip />} />
        <Area
          type="monotone"
          dataKey="rx_bps"
          name="Rx"
          stroke="#1d4ed8"
          strokeWidth={1.6}
          fill="#1d4ed8"
          fillOpacity={0.07}
          isAnimationActive={false}
        />
        <Area
          type="monotone"
          dataKey="tx_bps"
          name="Tx"
          stroke="#0f766e"
          strokeWidth={1.6}
          fill="#0f766e"
          fillOpacity={0.05}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

function trafficTick(value: string, bucketSeconds: number) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  if (bucketSeconds < 3600) return formatTime(value);
  if (bucketSeconds < 86400) {
    return `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${String(date.getHours()).padStart(2, "0")}:00`;
  }
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function TrafficHistoryTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const point: TrafficPoint = payload[0].payload;
  const band = (min: number | null, max: number | null) =>
    min == null || max == null ? "" : ` (${formatBps(min)} … ${formatBps(max)})`;
  return (
    <div className="rounded-md border border-line bg-panel px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium text-slate-300">{formatDateTime(label)}</p>
      <p className="flex items-center gap-2 text-slate-400">
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#1d4ed8" }} />
        Rx average
        <span className="ml-auto font-mono text-slate-200">
          {formatBps(point.rx_avg)}
          {band(point.rx_min, point.rx_max)}
        </span>
      </p>
      <p className="flex items-center gap-2 text-slate-400">
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#0f766e" }} />
        Tx average
        <span className="ml-auto font-mono text-slate-200">
          {formatBps(point.tx_avg)}
          {band(point.tx_min, point.tx_max)}
        </span>
      </p>
      <p className="mt-1 text-[10px] text-slate-500">{point.samples} sample(s) in bucket</p>
    </div>
  );
}

export function TrafficHistoryChart({
  data,
  bucketSeconds,
  height = 240,
}: {
  data: TrafficPoint[];
  bucketSeconds: number;
  height?: number;
}) {
  const chartData = data.map((point) => ({
    ...point,
    rx_band:
      point.rx_min == null || point.rx_max == null ? null : [point.rx_min, point.rx_max],
    tx_band:
      point.tx_min == null || point.tx_max == null ? null : [point.tx_min, point.tx_max],
  }));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#e8ebf0" strokeDasharray="3 6" vertical={false} />
        <XAxis
          dataKey="ts"
          tickFormatter={(value) => trafficTick(value, bucketSeconds)}
          tickLine={false}
          axisLine={false}
          minTickGap={40}
        />
        <YAxis tickFormatter={(value) => formatBpsAxis(value)} tickLine={false} axisLine={false} width={44} />
        <Tooltip content={<TrafficHistoryTooltip />} />
        <Area
          type="monotone"
          dataKey="rx_band"
          name="Rx min–max"
          stroke="none"
          fill="#1d4ed8"
          fillOpacity={0.13}
          activeDot={false}
          isAnimationActive={false}
        />
        <Area
          type="monotone"
          dataKey="tx_band"
          name="Tx min–max"
          stroke="none"
          fill="#0f766e"
          fillOpacity={0.1}
          activeDot={false}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="rx_avg"
          name="Rx avg"
          stroke="#1d4ed8"
          strokeWidth={1.8}
          dot={data.length <= 48 ? { r: 2 } : false}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="tx_avg"
          name="Tx avg"
          stroke="#0f766e"
          strokeWidth={1.8}
          dot={data.length <= 48 ? { r: 2 } : false}
          isAnimationActive={false}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

function opticsTick(value: string, range: "day" | "month" | "year") {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  if (range === "day") return formatTime(value);
  if (range === "month") return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return date.toLocaleDateString(undefined, { month: "short", year: "numeric" });
}

function dbm(value: number | null | undefined) {
  return value == null ? "—" : `${Number(value).toFixed(2)} dBm`;
}

function OpticsTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  const band =
    point.rx_min == null || point.rx_max == null
      ? ""
      : ` (${Number(point.rx_min).toFixed(1)} … ${Number(point.rx_max).toFixed(1)})`;
  return (
    <div className="rounded-md border border-line bg-panel px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium text-slate-300">{formatDateTime(label)}</p>
      <p className="flex items-center gap-2 text-slate-400">
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#1d4ed8" }} />
        Rx avg
        <span className="ml-auto font-mono text-slate-200">
          {dbm(point.rx_avg)}
          {band}
        </span>
      </p>
      <p className="flex items-center gap-2 text-slate-400">
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#0f766e" }} />
        Tx avg
        <span className="ml-auto font-mono text-slate-200">{dbm(point.tx_avg)}</span>
      </p>
      {point.temp_avg != null ? (
        <p className="mt-0.5 text-[11px] text-slate-500">Module {Number(point.temp_avg).toFixed(0)} °C</p>
      ) : null}
    </div>
  );
}

const countFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const compactFormatter = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });

function formatCount(value: number | null | undefined) {
  if (value == null) return "—";
  return value >= 10000 ? compactFormatter.format(value) : countFormatter.format(value);
}

type PlottedPacketBucket = Omit<UpstreamDailyBucket, "sent" | "received" | "lost"> & {
  sent: number | null;
  received: number | null;
  lost: number | null;
};

function plotPacketBuckets(data: UpstreamDailyBucket[]): PlottedPacketBucket[] {
  return data.map((bucket) =>
    bucket.samples ? bucket : { ...bucket, sent: null, received: null, lost: null, loss_pct: null }
  );
}

function sparsePointCount(data: UpstreamDailyBucket[]) {
  return data.filter((bucket) => bucket.samples > 0).length;
}

function UpstreamPacketTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const bucket: PlottedPacketBucket = payload[0].payload;
  return (
    <div className="rounded-md border border-line bg-panel px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium text-slate-300">{formatTime(label)}</p>
      <p className="flex items-center gap-2 text-slate-400">
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#1d4ed8" }} />
        Sent
        <span className="ml-auto font-mono text-slate-200">
          {bucket.sent == null ? "—" : countFormatter.format(bucket.sent)}
        </span>
      </p>
      <p className="flex items-center gap-2 text-slate-400">
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#0f766e" }} />
        Received
        <span className="ml-auto font-mono text-slate-200">
          {bucket.received == null ? "—" : countFormatter.format(bucket.received)}
        </span>
      </p>
      <p className="flex items-center gap-2 text-slate-400">
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#ef4444" }} />
        Lost
        <span className="ml-auto font-mono text-slate-200">
          {bucket.lost == null ? "—" : countFormatter.format(bucket.lost)} (
          {bucket.loss_pct == null ? "—" : `${bucket.loss_pct.toFixed(1)}%`})
        </span>
      </p>
    </div>
  );
}

export function UpstreamPacketChart({
  data,
  height = 220,
}: {
  data: UpstreamDailyBucket[];
  height?: number;
}) {
  const points = plotPacketBuckets(data);
  const sparse = sparsePointCount(data) <= 8;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={points} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#e8ebf0" strokeDasharray="3 6" vertical={false} />
        <XAxis
          dataKey="ts"
          tickFormatter={(value) => formatTime(value)}
          tickLine={false}
          axisLine={false}
          minTickGap={36}
        />
        <YAxis
          yAxisId="packets"
          tickFormatter={(value) => formatCount(value)}
          tickLine={false}
          axisLine={false}
          width={44}
        />
        <YAxis
          yAxisId="loss"
          orientation="right"
          domain={[0, 100]}
          tickFormatter={(value) => `${value}%`}
          tickLine={false}
          axisLine={false}
          width={36}
        />
        <Tooltip content={<UpstreamPacketTooltip />} />
        <Area
          yAxisId="packets"
          type="monotone"
          dataKey="sent"
          name="Sent"
          stroke="#1d4ed8"
          strokeWidth={1.5}
          fill="#1d4ed8"
          fillOpacity={0.08}
          dot={sparse ? { r: 2, strokeWidth: 0, fill: "#1d4ed8" } : false}
          isAnimationActive={false}
        />
        <Area
          yAxisId="packets"
          type="monotone"
          dataKey="received"
          name="Received"
          stroke="#0f766e"
          strokeWidth={1.6}
          fill="#0f766e"
          fillOpacity={0.12}
          dot={sparse ? { r: 2, strokeWidth: 0, fill: "#0f766e" } : false}
          isAnimationActive={false}
        />
        <Line
          yAxisId="loss"
          type="monotone"
          dataKey="loss_pct"
          name="Loss"
          stroke="#ef4444"
          strokeWidth={1.4}
          dot={sparse ? { r: 2, strokeWidth: 0, fill: "#ef4444" } : false}
          connectNulls={false}
          isAnimationActive={false}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

function UpstreamLatencyTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const bucket: UpstreamDailyBucket = payload[0].payload;
  return (
    <div className="rounded-md border border-line bg-panel px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium text-slate-300">{formatTime(label)}</p>
      {[
        { label: "Normal (avg)", value: bucket.avg_rtt_ms, color: "#1d4ed8" },
        { label: "Peak", value: bucket.peak_rtt_ms, color: "#d97706" },
        { label: "Best", value: bucket.min_rtt_ms, color: "#94a3b8" },
      ].map((entry) => (
        <p key={entry.label} className="flex items-center gap-2 text-slate-400">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: entry.color }} />
          {entry.label}
          <span className="ml-auto font-mono text-slate-200">
            {entry.value == null ? "—" : `${entry.value.toFixed(1)} ms`}
          </span>
        </p>
      ))}
    </div>
  );
}

export function UpstreamLatencyChart({
  data,
  height = 220,
}: {
  data: UpstreamDailyBucket[];
  height?: number;
}) {
  const sparse = sparsePointCount(data) <= 8;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#e8ebf0" strokeDasharray="3 6" vertical={false} />
        <XAxis
          dataKey="ts"
          tickFormatter={(value) => formatTime(value)}
          tickLine={false}
          axisLine={false}
          minTickGap={36}
        />
        <YAxis
          tickFormatter={(value) => `${Math.round(value)} ms`}
          tickLine={false}
          axisLine={false}
          width={52}
        />
        <Tooltip content={<UpstreamLatencyTooltip />} />
        <Line
          type="monotone"
          dataKey="avg_rtt_ms"
          name="Normal"
          stroke="#1d4ed8"
          strokeWidth={1.7}
          dot={sparse ? { r: 2.4, strokeWidth: 0, fill: "#1d4ed8" } : false}
          connectNulls={false}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="peak_rtt_ms"
          name="Peak"
          stroke="#d97706"
          strokeWidth={1.5}
          strokeDasharray="4 3"
          dot={sparse ? { r: 2.4, strokeWidth: 0, fill: "#d97706" } : false}
          connectNulls={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export const FLEET_COLORS = [
  "#1d4ed8",
  "#0f766e",
  "#d97706",
  "#dc2626",
  "#7c3aed",
  "#0891b2",
  "#65a30d",
  "#db2777",
  "#475569",
  "#ea580c",
  "#2563eb",
  "#059669",
];

function FleetCompareTooltip({ active, payload, label, unit }: any) {
  if (!active || !payload?.length) return null;
  const entries = payload
    .filter((entry: any) => entry.value != null)
    .sort((a: any, b: any) => b.value - a.value);
  if (!entries.length) return null;
  return (
    <div className="max-h-64 overflow-y-auto rounded-md border border-line bg-panel px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium text-slate-300">{formatTime(label)}</p>
      {entries.map((entry: any) => (
        <p key={entry.dataKey} className="flex items-center gap-2 text-slate-400">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: entry.color }} />
          <span className="truncate">{entry.name}</span>
          <span className="ml-auto pl-3 font-mono text-slate-200">
            {unit === "pct" ? `${Number(entry.value).toFixed(1)}%` : `${Number(entry.value).toFixed(1)} ms`}
          </span>
        </p>
      ))}
    </div>
  );
}

export function FleetCompareChart({
  data,
  series,
  unit,
  height = 240,
}: {
  data: Record<string, string | number | null>[];
  series: { key: string; label: string; color: string }[];
  unit: "pct" | "ms";
  height?: number;
}) {
  const populated = data.filter((row) => series.some((item) => row[item.key] != null)).length;
  const sparse = populated <= 8;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#e8ebf0" strokeDasharray="3 6" vertical={false} />
        <XAxis
          dataKey="ts"
          tickFormatter={(value) => formatTime(value)}
          tickLine={false}
          axisLine={false}
          minTickGap={40}
        />
        <YAxis
          domain={unit === "pct" ? [0, "auto"] : ["auto", "auto"]}
          tickFormatter={(value) => (unit === "pct" ? `${Math.round(value)}%` : `${Math.round(value)} ms`)}
          tickLine={false}
          axisLine={false}
          width={unit === "pct" ? 44 : 52}
        />
        <Tooltip content={(props) => <FleetCompareTooltip {...props} unit={unit} />} />
        {series.map((item) => (
          <Line
            key={item.key}
            type="monotone"
            dataKey={item.key}
            name={item.label}
            stroke={item.color}
            strokeWidth={1.6}
            dot={sparse ? { r: 2, strokeWidth: 0, fill: item.color } : false}
            connectNulls={false}
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

export function OpticsChart({
  data,
  range = "day",
  height = 240,
}: {
  data: {
    ts: string;
    rx_avg: number | null;
    rx_min: number | null;
    rx_max: number | null;
    tx_avg: number | null;
  }[];
  range?: "day" | "month" | "year";
  height?: number;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#e8ebf0" strokeDasharray="3 6" vertical={false} />
        <XAxis
          dataKey="ts"
          tickFormatter={(value) => opticsTick(value, range)}
          tickLine={false}
          axisLine={false}
          minTickGap={48}
        />
        <YAxis
          domain={["auto", "auto"]}
          tickFormatter={(value) => Number(value).toFixed(1)}
          tickLine={false}
          axisLine={false}
          width={44}
        />
        <Tooltip content={<OpticsTooltip />} />
        <Line
          type="monotone"
          dataKey="rx_avg"
          name="Rx"
          stroke="#1d4ed8"
          strokeWidth={1.6}
          dot={data.length <= 48 ? { r: 2 } : false}
          connectNulls={false}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="tx_avg"
          name="Tx"
          stroke="#0f766e"
          strokeWidth={1.6}
          dot={data.length <= 48 ? { r: 2 } : false}
          connectNulls={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

function PercentTooltip({ active, payload, label }: any) {  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-line bg-panel px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium text-slate-300">{formatTime(label)}</p>
      {payload.map((entry: any) => (
        <p key={entry.dataKey} className="flex items-center gap-2 text-slate-400">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: entry.color }} />
          <span className="capitalize">{entry.name}</span>
          <span className="ml-auto font-mono text-slate-200">
            {entry.value == null ? "—" : `${Number(entry.value).toFixed(0)}%`}
          </span>
        </p>
      ))}
    </div>
  );
}

export function ResourceChart({
  data,
  height = 220,
}: {
  data: { ts: string; cpu: number | null; memory: number | null }[];
  height?: number;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#e8ebf0" strokeDasharray="3 6" vertical={false} />
        <XAxis
          dataKey="ts"
          tickFormatter={(value) => formatTime(value)}
          tickLine={false}
          axisLine={false}
          minTickGap={40}
        />
        <YAxis domain={[0, 100]} tickFormatter={(value) => `${value}%`} tickLine={false} axisLine={false} width={40} />
        <Tooltip content={<PercentTooltip />} />
        <Line
          type="monotone"
          dataKey="cpu"
          name="CPU"
          stroke="#1d4ed8"
          strokeWidth={1.6}
          dot={false}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="memory"
          name="Memory"
          stroke="#64748b"
          strokeWidth={1.6}
          dot={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function ConfidenceBar({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-700/70">
        <div
          className={pct >= 75 ? "h-full rounded-full bg-rose-400" : pct >= 55 ? "h-full rounded-full bg-amber-400" : "h-full rounded-full bg-emerald-400"}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="font-mono text-[11px] text-slate-400">{pct}%</span>
    </div>
  );
}
