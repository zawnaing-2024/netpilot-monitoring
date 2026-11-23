import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { Activity, ChartLine, Search, X } from "lucide-react";
import { api, type InterfaceInfo } from "../lib/api";
import { formatBps } from "../lib/format";
import { TrafficHistoryChart } from "./charts";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorMessage,
  IconButton,
  Input,
  LoadingBlock,
  Modal,
  Select,
} from "./ui";

const RANGES = [
  { key: "1h", label: "1h", hours: 1 },
  { key: "2h", label: "2h", hours: 2 },
  { key: "6h", label: "6h", hours: 6 },
  { key: "24h", label: "24h", hours: 24 },
  { key: "7d", label: "7d", hours: 168 },
  { key: "custom", label: "Custom", hours: 0 },
] as const;

export type RangeKey = (typeof RANGES)[number]["key"];

export type TrafficWindow = {
  range: RangeKey;
  customStart: string;
  customEnd: string;
};

export const DEFAULT_TRAFFIC_WINDOW: TrafficWindow = { range: "24h", customStart: "", customEnd: "" };

function localInput(value: Date) {
  const local = new Date(value.getTime() - value.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

export function trafficWindowParams(selection: TrafficWindow, maxDays = 400) {
  if (selection.range === "custom") {
    if (!selection.customStart || !selection.customEnd) return null;
    const start = new Date(selection.customStart);
    const end = new Date(selection.customEnd);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return null;
    if (end.getTime() - start.getTime() > maxDays * 86400000) return null;
    return { start: start.toISOString(), end: end.toISOString() };
  }
  const hours = RANGES.find((item) => item.key === selection.range)?.hours ?? 24;
  return { hours };
}

export function trafficWindowHint(selection: TrafficWindow, maxDays = 400) {
  if (selection.range !== "custom") return "";
  if (!selection.customStart || !selection.customEnd) return "Choose a start and end time for the custom range.";
  const start = new Date(selection.customStart);
  const end = new Date(selection.customEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    return "The end time must be after the start time.";
  }
  if (end.getTime() - start.getTime() > maxDays * 86400000) {
    return `Custom range is limited to ${maxDays} days.`;
  }
  return "";
}

export function rangeLabel(selection: TrafficWindow) {
  const preset = RANGES.find((item) => item.key === selection.range);
  if (!preset || selection.range !== "custom") return preset?.label ?? selection.range;
  if (!selection.customStart || !selection.customEnd) return "Custom";
  const start = new Date(selection.customStart);
  const end = new Date(selection.customEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "Custom";
  const format = (value: Date) =>
    value.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  return `${format(start)} → ${format(end)}`;
}

export function TrafficRangePicker({
  value,
  onChange,
}: {
  value: TrafficWindow;
  onChange: (value: TrafficWindow) => void;
}) {
  const select = (key: RangeKey) => {
    if (key === "custom" && (!value.customStart || !value.customEnd)) {
      const now = new Date();
      onChange({
        ...value,
        range: key,
        customStart: localInput(new Date(now.getTime() - 60 * 60000)),
        customEnd: localInput(now),
      });
      return;
    }
    onChange({ ...value, range: key });
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center overflow-hidden rounded-md border border-line text-[11px]">
        {RANGES.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => select(item.key)}
            className={clsx(
              "px-2 py-1.5 transition",
              value.range === item.key ? "bg-white/[0.08] text-white" : "text-slate-400 hover:text-slate-200"
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      {value.range === "custom" ? (
        <div className="flex items-center gap-1.5">
          <Input
            type="datetime-local"
            aria-label="Custom range start"
            className="w-[168px] px-2 py-1 text-[11px]"
            value={value.customStart}
            max={value.customEnd || undefined}
            onChange={(event) => onChange({ ...value, customStart: event.target.value })}
          />
          <span className="text-[10px] text-slate-500">→</span>
          <Input
            type="datetime-local"
            aria-label="Custom range end"
            className="w-[168px] px-2 py-1 text-[11px]"
            value={value.customEnd}
            min={value.customStart || undefined}
            onChange={(event) => onChange({ ...value, customEnd: event.target.value })}
          />
        </div>
      ) : null}
    </div>
  );
}

const SIDES = [
  { key: "rx", label: "Rx", color: "#1d4ed8" },
  { key: "tx", label: "Tx", color: "#0f766e" },
] as const;

const METRICS = ["avg", "min", "max"] as const;

type StoredSelection = TrafficWindow & {
  interfaces: string[];
};

function storageKey(deviceId: number) {
  return `netpilot:traffic-graphs:${deviceId}`;
}

function hasStoredSelection(deviceId: number) {
  try {
    return localStorage.getItem(storageKey(deviceId)) !== null;
  } catch {
    return false;
  }
}

function persistSelection(deviceId: number, selection: StoredSelection) {
  try {
    localStorage.setItem(storageKey(deviceId), JSON.stringify(selection));
  } catch {
    /* private mode or storage disabled */
  }
}

function loadSelection(deviceId: number, fallbackInterface: string): StoredSelection {
  try {
    const raw = localStorage.getItem(storageKey(deviceId));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredSelection>;
      const range = RANGES.some((item) => item.key === parsed.range) ? (parsed.range as RangeKey) : "24h";
      const interfaces = Array.isArray(parsed.interfaces)
        ? parsed.interfaces.filter((item): item is string => typeof item === "string")
        : [];
      const customStart = typeof parsed.customStart === "string" ? parsed.customStart : "";
      const customEnd = typeof parsed.customEnd === "string" ? parsed.customEnd : "";
      return { range, customStart, customEnd, interfaces };
    }
  } catch {
    /* fall through to defaults */
  }
  return { ...DEFAULT_TRAFFIC_WINDOW, interfaces: fallbackInterface ? [fallbackInterface] : [] };
}

function bucketLabel(seconds: number) {
  if (seconds < 60) return `${seconds}s buckets`;
  if (seconds % 3600 === 0) return `${seconds / 3600}h buckets`;
  return `${Math.round(seconds / 60)}m buckets`;
}

function interfaceStatus(iface: InterfaceInfo | undefined) {
  if (!iface) return null;
  if (iface.disabled) return { label: "disabled", tone: "muted" as const };
  if (iface.running) return { label: "up", tone: "success" as const };
  return { label: "down", tone: "danger" as const };
}

export function InterfaceTrafficSection({
  deviceId,
  interfaces,
  upstreamInterface,
}: {
  deviceId: number;
  interfaces: InterfaceInfo[];
  upstreamInterface: string;
}) {
  const fallbackInterface =
    upstreamInterface && interfaces.some((item) => item.name === upstreamInterface) ? upstreamInterface : "";
  const [selection, setSelection] = useState<StoredSelection>(() => loadSelection(deviceId, fallbackInterface));

  useEffect(() => {
    if (!upstreamInterface) return;
    if (!interfaces.some((item) => item.name === upstreamInterface)) return;
    if (hasStoredSelection(deviceId)) return;
    setSelection((previous) => {
      if (previous.interfaces.length) return previous;
      const next = { ...previous, interfaces: [upstreamInterface] };
      persistSelection(deviceId, next);
      return next;
    });
  }, [upstreamInterface, interfaces, deviceId]);

  const update = (next: StoredSelection) => {
    setSelection(next);
    persistSelection(deviceId, next);
  };

  const available = useMemo(() => {
    const selected = new Set(selection.interfaces);
    const options = interfaces.filter((item) => !selected.has(item.name));
    const sortByName = (a: InterfaceInfo, b: InterfaceInfo) => a.name.localeCompare(b.name);
    return {
      running: options.filter((item) => item.running && !item.disabled).sort(sortByName),
      inactive: options.filter((item) => !(item.running && !item.disabled)).sort(sortByName),
    };
  }, [interfaces, selection.interfaces]);

  const optionsEmpty = !available.running.length && !available.inactive.length;

  const addInterface = (name: string) => {
    if (!name || selection.interfaces.includes(name)) return;
    update({ ...selection, interfaces: [...selection.interfaces, name] });
  };

  const removeInterface = (name: string) => {
    update({ ...selection, interfaces: selection.interfaces.filter((item) => item !== name) });
  };

  return (
    <Card>
      <CardHeader
        title="Interface traffic"
        subtitle="Chart any upstream, PPPoE, VLAN or physical link — average rate with its min–max envelope."
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <TrafficRangePicker
              value={selection}
              onChange={(next) => update({ ...selection, ...next })}
            />
            <Select
              value=""
              onChange={(event) => addInterface(event.target.value)}
              disabled={optionsEmpty}
              className="w-52"
              aria-label="Add interface traffic chart"
            >
              <option value="">{selection.interfaces.length ? "Add interface…" : "Select an interface…"}</option>
              {available.running.length ? (
                <optgroup label="Running">
                  {available.running.map((item) => (
                    <option key={item.name} value={item.name}>
                      {item.name}
                      {item.type ? ` · ${item.type}` : ""}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {available.inactive.length ? (
                <optgroup label="Down / disabled">
                  {available.inactive.map((item) => (
                    <option key={item.name} value={item.name}>
                      {item.name}
                      {item.type ? ` · ${item.type}` : ""}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </Select>
          </div>
        }
      />
      <div className="px-5 pb-5 pt-4">
        {selection.interfaces.length ? (
          <div className="grid gap-4 xl:grid-cols-2">
            {selection.interfaces.map((name) => (
              <InterfaceTrafficPanel
                key={name}
                deviceId={deviceId}
                name={name}
                iface={interfaces.find((item) => item.name === name)}
                selection={selection}
                onSelectionChange={(next) => update({ ...selection, ...next })}
                isUpstream={name === upstreamInterface}
                onRemove={() => removeInterface(name)}
              />
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line bg-panel2/30 px-6 py-10 text-center">
            <Activity className="h-5 w-5 text-slate-600" />
            <p className="mt-2 text-sm font-medium text-slate-300">No interfaces selected</p>
            <p className="mt-1 max-w-md text-xs text-slate-500">
              Use the picker above to add the upstream link or any other interface. Your selection is remembered for
              this device.
            </p>
          </div>
        )}

        <InterfaceTrafficList deviceId={deviceId} interfaces={interfaces} />
      </div>
    </Card>
  );
}

export function InterfaceTrafficList({
  deviceId,
  interfaces,
  title = "All interfaces",
  subtitle = "Open the same average/min/max graph for any interface.",
  className = "mt-5 border-t border-line/60 pt-4",
}: {
  deviceId: number;
  interfaces: InterfaceInfo[];
  title?: string;
  subtitle?: string;
  className?: string;
}) {
  const [interfaceSearch, setInterfaceSearch] = useState("");
  const [graphInterfaceName, setGraphInterfaceName] = useState<string | null>(null);

  const filteredInterfaces = useMemo(() => {
    const query = interfaceSearch.trim().toLowerCase();
    const matches = query
      ? interfaces.filter(
          (item) =>
            item.name.toLowerCase().includes(query) ||
            (item.type ?? "").toLowerCase().includes(query) ||
            (item.comment ?? "").toLowerCase().includes(query)
        )
      : interfaces;
    return [...matches].sort(
      (a, b) =>
        Number(b.running && !b.disabled) - Number(a.running && !a.disabled) ||
        a.name.localeCompare(b.name)
    );
  }, [interfaces, interfaceSearch]);
  const shownInterfaces = filteredInterfaces.slice(0, 100);
  const graphInterface = graphInterfaceName
    ? (interfaces.find((item) => item.name === graphInterfaceName) ?? null)
    : null;

  return (
    <div className={className}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-slate-200">{title}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">{subtitle}</p>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <Input
            className="w-56 py-1.5 pl-8 text-xs"
            placeholder="Search interfaces…"
            aria-label="Search interfaces"
            value={interfaceSearch}
            onChange={(event) => setInterfaceSearch(event.target.value)}
          />
        </div>
      </div>
      {!interfaces.length ? (
        <p className="mt-3 rounded-md border border-dashed border-line px-4 py-6 text-center text-[11px] text-slate-500">
          No interfaces collected for this router yet.
        </p>
      ) : shownInterfaces.length ? (
        <div className="mt-3 max-h-80 overflow-y-auto rounded-md border border-line/70">
          <table className="table-base">
            <thead className="sticky top-0 z-10">
              <tr>
                <th>Interface</th>
                <th>State</th>
                <th>Type</th>
                <th className="text-right">Traffic</th>
              </tr>
            </thead>
            <tbody>
              {shownInterfaces.map((item) => {
                const status = interfaceStatus(item);
                return (
                  <tr key={item.name}>
                    <td>
                      <p className="font-medium text-slate-200">{item.name}</p>
                      {item.comment ? (
                        <p className="max-w-[280px] truncate text-[10px] text-slate-500">{item.comment}</p>
                      ) : null}
                    </td>
                    <td>
                      {status ? (
                        <Badge tone={status.tone} dot>
                          {status.label}
                        </Badge>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="text-xs text-slate-400">{item.type || "—"}</td>
                    <td className="text-right">
                      <Button variant="ghost" size="sm" onClick={() => setGraphInterfaceName(item.name)}>
                        <ChartLine className="h-3.5 w-3.5" />
                        Graph
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filteredInterfaces.length > shownInterfaces.length ? (
            <p className="border-t border-line/50 px-3 py-2 text-center text-[10px] text-slate-500">
              Showing {shownInterfaces.length} of {filteredInterfaces.length} · refine the search to narrow the list
            </p>
          ) : null}
        </div>
      ) : (
        <p className="mt-3 rounded-md border border-dashed border-line px-4 py-6 text-center text-[11px] text-slate-500">
          No interfaces match “{interfaceSearch}”.
        </p>
      )}
      <InterfaceTrafficModal
        deviceId={deviceId}
        iface={graphInterface}
        onClose={() => setGraphInterfaceName(null)}
      />
    </div>
  );
}

export function InterfaceTrafficPanel({
  deviceId,
  name,
  iface,
  selection,
  onSelectionChange,
  isUpstream = false,
  onRemove,
  showHeader = true,
}: {
  deviceId: number;
  name: string;
  iface: InterfaceInfo | undefined;
  selection: TrafficWindow;
  onSelectionChange?: (selection: TrafficWindow) => void;
  isUpstream?: boolean;
  onRemove?: () => void;
  showHeader?: boolean;
}) {
  const params = trafficWindowParams(selection);
  const query = useQuery({
    queryKey: ["interface-series", deviceId, name, params],
    queryFn: () => api.devices.series(deviceId, name, params!),
    enabled: Boolean(params),
    refetchInterval: 30000,
  });

  const series = query.data;
  const status = interfaceStatus(iface);
  const liveCurrent = { rx: iface?.rx_bps ?? 0, tx: iface?.tx_bps ?? 0 };

  return (
    <div className="rounded-lg border border-line bg-panel2/30">
      {showHeader ? (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/60 px-4 py-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate text-sm font-semibold text-slate-100">{name}</p>
              {status ? (
                <Badge tone={status.tone} dot>
                  {status.label}
                </Badge>
              ) : null}
              {isUpstream ? <Badge tone="info">upstream</Badge> : null}
              {iface?.type ? (
                <span className="rounded border border-line bg-panel px-1.5 py-0.5 text-[10px] text-slate-500">
                  {iface.type}
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 truncate text-[11px] text-slate-500">
              {iface?.comment ||
                (iface?.speed_bps ? `${formatBps(iface.speed_bps)} link` : "Traffic history from collected samples")}
            </p>
          </div>
          {onSelectionChange || onRemove ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {onSelectionChange ? <TrafficRangePicker value={selection} onChange={onSelectionChange} /> : null}
              {onRemove ? (
                <IconButton label={`Remove ${name} from traffic charts`} className="h-7 w-7" onClick={onRemove}>
                  <X className="h-3.5 w-3.5" />
                </IconButton>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-2 px-4 pt-3 sm:grid-cols-2">
        {SIDES.map((side) => {
          const summary = series?.summary[side.key];
          return (
            <div key={side.key} className="rounded-md border border-line/70 bg-panel px-3 py-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5 font-semibold uppercase tracking-[0.08em] text-slate-400">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: side.color }} />
                  {side.label}
                </span>
                <span className="font-mono text-slate-300">
                  now {formatBps(summary?.current ?? liveCurrent[side.key])}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {METRICS.map((metric) => (
                  <div key={metric}>
                    <p className="text-[9.5px] uppercase tracking-[0.08em] text-slate-500">{metric}</p>
                    <p className="font-mono text-[11.5px] text-slate-200">{formatBps(summary?.[metric])}</p>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {!params ? (
        <div className="flex h-[200px] items-center justify-center px-4 text-center text-[11px] text-amber-300">
          {trafficWindowHint(selection) || "Choose a valid custom range."}
        </div>
      ) : query.isLoading ? (
        <LoadingBlock label="Loading traffic history…" />
      ) : query.isError ? (
        <div className="px-4 pb-4 pt-3">
          <ErrorMessage
            message={query.error instanceof Error ? query.error.message : "Could not load traffic history."}
          />
        </div>
      ) : series && series.points.length ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 text-[10px] text-slate-500">
            <span className="flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-1.5">
                <span className="h-0.5 w-4 rounded-full" style={{ background: "#1d4ed8" }} />
                Rx avg
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-0.5 w-4 rounded-full" style={{ background: "#0f766e" }} />
                Tx avg
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-3 rounded-sm bg-[#1d4ed8]/20" />
                min–max
              </span>
            </span>
            <span>
              {rangeLabel(selection)} · {bucketLabel(series.bucket_seconds)} ·{" "}
              {series.source === "raw" ? "raw samples" : "hourly rollups"}
            </span>
          </div>
          <div className="px-2 pb-3 pt-2">
            <TrafficHistoryChart data={series.points} bucketSeconds={series.bucket_seconds} height={200} />
          </div>
        </>
      ) : (
        <div className="flex h-[200px] items-center justify-center text-[11px] text-slate-500">
          No traffic samples for this range.
        </div>
      )}
    </div>
  );
}

export function InterfaceTrafficModal({
  deviceId,
  iface,
  interfaceName,
  onClose,
}: {
  deviceId: number;
  iface: InterfaceInfo | null;
  interfaceName?: string;
  onClose: () => void;
}) {
  const [selection, setSelection] = useState<TrafficWindow>(DEFAULT_TRAFFIC_WINDOW);
  const name = iface?.name ?? interfaceName ?? "";
  return (
    <Modal
      open={Boolean(name)}
      onClose={onClose}
      title={name ? `${name} traffic` : "Interface traffic"}
      description={
        name
          ? [iface?.type, iface?.comment].filter(Boolean).join(" · ") ||
            "Average line with the min–max spread per bucket."
          : undefined
      }
      wide
    >
      {name ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-slate-500">Average rate · shaded min–max envelope</p>
            <TrafficRangePicker value={selection} onChange={setSelection} />
          </div>
          <InterfaceTrafficPanel
            deviceId={deviceId}
            name={name}
            iface={iface ?? undefined}
            selection={selection}
            showHeader={false}
          />
        </div>
      ) : null}
    </Modal>
  );
}
