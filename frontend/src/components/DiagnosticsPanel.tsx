import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, Globe2, History, Play, Radar, RotateCcw, Terminal } from "lucide-react";
import { api, type Device, type DiagnosticResult, type TraceRun } from "../lib/api";
import { formatAgo, formatDateTime } from "../lib/format";
import { TracerouteTable } from "./TracerouteTable";
import { Button, ErrorMessage, Field, Input, Select, Spinner } from "./ui";

const TARGET_STORAGE_KEY = "netpilot:diagnostics-target";
const COUNT_STORAGE_KEY = "netpilot:diagnostics-count";
const MODE_STORAGE_KEY = "netpilot:diagnostics-mode";
const SOURCE_INTERFACE_STORAGE_KEY = "netpilot:diagnostics-source-interface";
const SOURCE_IP_STORAGE_KEY = "netpilot:diagnostics-source-ip";
const DEFAULT_TARGET = "8.8.8.8";
const DEFAULT_COUNT = "4";

type ToolMode = "ping" | "traceroute";

function lastTarget(): string {
  try {
    return localStorage.getItem(TARGET_STORAGE_KEY) || DEFAULT_TARGET;
  } catch {
    return DEFAULT_TARGET;
  }
}

function lastCount(): string {
  try {
    const stored = Number(localStorage.getItem(COUNT_STORAGE_KEY));
    return Number.isInteger(stored) && stored >= 1 && stored <= 20 ? String(stored) : DEFAULT_COUNT;
  } catch {
    return DEFAULT_COUNT;
  }
}

function lastMode(): ToolMode {
  try {
    return localStorage.getItem(MODE_STORAGE_KEY) === "traceroute" ? "traceroute" : "ping";
  } catch {
    return "ping";
  }
}

function rememberTarget(value: string) {
  try {
    localStorage.setItem(TARGET_STORAGE_KEY, value);
  } catch {
    // storage unavailable; the current run still proceeds
  }
}

function rememberCount(value: number) {
  try {
    localStorage.setItem(COUNT_STORAGE_KEY, String(value));
  } catch {
    // storage unavailable; the current run still proceeds
  }
}

function rememberMode(value: ToolMode) {
  try {
    localStorage.setItem(MODE_STORAGE_KEY, value);
  } catch {
    // storage unavailable; the current run still proceeds
  }
}

function lastSource(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function rememberSource(key: string, value: string) {
  try {
    if (value) {
      localStorage.setItem(key, value);
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // storage unavailable; the current run still proceeds
  }
}

function clearRemembered() {
  try {
    [TARGET_STORAGE_KEY, COUNT_STORAGE_KEY, MODE_STORAGE_KEY, SOURCE_INTERFACE_STORAGE_KEY, SOURCE_IP_STORAGE_KEY].forEach(
      (key) => localStorage.removeItem(key)
    );
  } catch {
    // storage unavailable; the form still resets
  }
}

export function DiagnosticsPanel({
  devices,
  fixedDeviceId,
}: {
  devices: Device[];
  fixedDeviceId?: number;
}) {
  const [deviceId, setDeviceId] = useState<string>(fixedDeviceId ? String(fixedDeviceId) : devices[0] ? String(devices[0].id) : "");
  const [mode, setMode] = useState<ToolMode>(lastMode);
  const [address, setAddress] = useState(lastTarget);
  const [count, setCount] = useState(lastCount);
  const [sourceInterface, setSourceInterface] = useState(() => lastSource(SOURCE_INTERFACE_STORAGE_KEY));
  const [sourceIp, setSourceIp] = useState(() => lastSource(SOURCE_IP_STORAGE_KEY));
  const [result, setResult] = useState<DiagnosticResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedRun, setSavedRun] = useState<TraceRun | null>(null);
  const queryClient = useQueryClient();

  const numericDeviceId = Number(deviceId);
  const detailQuery = useQuery({
    queryKey: ["device", numericDeviceId],
    queryFn: () => api.devices.get(numericDeviceId),
    enabled: Number.isFinite(numericDeviceId) && numericDeviceId > 0,
    staleTime: 30000,
  });
  const tracesQuery = useQuery({
    queryKey: ["traceroutes", numericDeviceId],
    queryFn: () => api.automation.traceroutes({ device_id: numericDeviceId, limit: 8 }),
    enabled: Number.isFinite(numericDeviceId) && numericDeviceId > 0,
    staleTime: 15000,
  });
  const sourceInterfaces = (detailQuery.data?.interfaces ?? [])
    .filter((iface) => !iface.disabled)
    .sort((left, right) => {
      const leftPppoe = `${left.type} ${left.name}`.toLowerCase().includes("pppoe") ? 1 : 0;
      const rightPppoe = `${right.type} ${right.name}`.toLowerCase().includes("pppoe") ? 1 : 0;
      return leftPppoe - rightPppoe || left.name.localeCompare(right.name);
    });
  const sourceAddresses = (detailQuery.data?.addresses ?? []).filter((address) => !address.disabled);
  const configuredAddresses = sourceAddresses.filter((address) => !address.dynamic);
  const dynamicAddresses = sourceAddresses.filter((address) => address.dynamic);

  const activeDeviceRef = useRef(deviceId);
  useEffect(() => {
    if (activeDeviceRef.current !== deviceId) {
      activeDeviceRef.current = deviceId;
      setSourceInterface("");
      setSourceIp("");
    }
    setResult(null);
    setSavedRun(null);
  }, [deviceId]);

  useEffect(() => {
    const detail = detailQuery.data;
    if (!detail) return;
    const interfaceNames = (detail.interfaces ?? []).filter((iface) => !iface.disabled).map((iface) => iface.name);
    const addressValues = (detail.addresses ?? []).filter((entry) => !entry.disabled).map((entry) => entry.address);
    setSourceInterface((current) => (current && !interfaceNames.includes(current) ? "" : current));
    setSourceIp((current) => (current && !addressValues.includes(current) ? "" : current));
  }, [detailQuery.data]);

  useEffect(() => {
    setResult(null);
    setSavedRun(null);
  }, [mode]);

  const viewSavedRun = (run: TraceRun) => {
    setSavedRun(run);
    setError(null);
    setResult({ ok: true, result: { rows: run.rows, summary: run.summary, raw: [] } });
  };

  const run = async () => {
    if (!deviceId || !address.trim()) return;
    rememberTarget(address.trim());
    rememberSource(SOURCE_INTERFACE_STORAGE_KEY, sourceInterface);
    rememberSource(SOURCE_IP_STORAGE_KEY, sourceIp);
    const pingCount = Number(count) || 4;
    if (mode === "ping") rememberCount(pingCount);
    setLoading(true);
    setError(null);
    setResult(null);
    setSavedRun(null);
    const source = {
      source_ip: sourceIp ? sourceIp.split("/", 1)[0] : undefined,
      source_interface: sourceInterface || undefined,
    };
    try {
      const response =
        mode === "ping"
          ? await api.automation.ping({
              device_id: Number(deviceId),
              address: address.trim(),
              count: pingCount,
              ...source,
            })
          : await api.automation.traceroute({ device_id: Number(deviceId), address: address.trim(), ...source });
      setResult(response);
      if (mode === "traceroute" && response.ok) {
        void queryClient.invalidateQueries({ queryKey: ["traceroutes", numericDeviceId] });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Diagnostic failed");
    } finally {
      setLoading(false);
    }
  };

  const resetDiagnostics = () => {
    clearRemembered();
    setMode("ping");
    setAddress(DEFAULT_TARGET);
    setCount(DEFAULT_COUNT);
    setSourceInterface("");
    setSourceIp("");
    setResult(null);
    setSavedRun(null);
    setError(null);
  };

  const rows = result?.result?.rows ?? [];
  const summary = result?.result?.summary ?? {};

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {!fixedDeviceId ? (
          <Field label="Run from device" className="lg:col-span-1">
            <Select value={deviceId} onChange={(event) => setDeviceId(event.target.value)}>
              {devices.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label="Tool">
          <Select
            value={mode}
            onChange={(event) => {
              const next = event.target.value as ToolMode;
              setMode(next);
              rememberMode(next);
            }}
          >
            <option value="ping">Ping</option>
            <option value="traceroute">Traceroute</option>
          </Select>
        </Field>
        <Field label="Target address (IP or DNS name)">
          <Input value={address} onChange={(event) => setAddress(event.target.value)} placeholder="8.8.8.8 or example.com" />
        </Field>
        {mode === "ping" ? (
          <Field label="Count">
            <Input
              type="number"
              min={1}
              max={20}
              value={count}
              onChange={(event) => setCount(event.target.value)}
            />
          </Field>
        ) : null}
        <Field label="Source interface">
          <Select value={sourceInterface} onChange={(event) => setSourceInterface(event.target.value)}>
            <option value="">Router default</option>
            {sourceInterfaces.map((iface) => (
              <option key={iface.id} value={iface.name}>
                {iface.name}
                {iface.type ? ` · ${iface.type}` : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Source IP">
          <Select value={sourceIp} onChange={(event) => setSourceIp(event.target.value)}>
            <option value="">Router default</option>
            {configuredAddresses.length ? (
              <optgroup label="Configured addresses">
                {configuredAddresses.map((entry) => (
                  <option key={`${entry.id}-${entry.address}`} value={entry.address}>
                    {entry.address}
                    {entry.interface ? ` · ${entry.interface}` : ""}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {dynamicAddresses.length ? (
              <optgroup label="Dynamic addresses">
                {dynamicAddresses.map((entry) => (
                  <option key={`${entry.id}-${entry.address}`} value={entry.address}>
                    {entry.address}
                    {entry.interface ? ` · ${entry.interface}` : ""}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </Select>
        </Field>
      </div>

      <p className="text-[11px] text-slate-500">
        Source interface and source IP are optional; leave both on router default to let RouterOS choose the outgoing
        path. DNS names are resolved to an IP on the NetPilot server before the tool runs on the router.
      </p>

      <div className="flex items-center gap-3">
        <Button onClick={run} loading={loading} disabled={!deviceId || !address.trim()}>
          <Play className="h-4 w-4" />
          Run {mode}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={resetDiagnostics}
          title="Clear the remembered tool, target, count and source selections"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Reset
        </Button>
        <span className="text-xs text-slate-500">Executed on the router via RouterOS — results come from the device itself.</span>
      </div>

      {mode === "traceroute" && tracesQuery.data?.length ? (
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-slate-500">Recent traceroutes</p>
          <div className="space-y-1">
            {tracesQuery.data.map((runItem) => (
              <button
                key={runItem.id}
                type="button"
                onClick={() => viewSavedRun(runItem)}
                className={`flex w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition ${
                  savedRun?.id === runItem.id
                    ? "border-accent/50 bg-accent/[0.06]"
                    : "border-line/70 hover:border-line hover:bg-panel2/70"
                }`}
              >
                <Clock className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                <span className="font-mono text-slate-300">{runItem.target}</span>
                {runItem.source_interface || runItem.source_ip ? (
                  <span className="hidden truncate text-slate-500 sm:inline">
                    via {runItem.source_interface || runItem.source_ip}
                  </span>
                ) : null}
                <span className="ml-auto flex shrink-0 items-center gap-2 text-slate-500">
                  <span>{runItem.hops} hops</span>
                  <span>{formatAgo(runItem.created_at)}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {error ? <ErrorMessage message={error} /> : null}

      {loading ? (
        <div className="flex items-center gap-2 rounded-md border border-line bg-[#060b16] px-4 py-6 text-sm text-slate-400">
          <Spinner /> Running {mode} on the router…
        </div>
      ) : null}

      {result && !loading ? (
        result.ok ? (
          <div className="space-y-3">
            {savedRun ? (
              <div className="flex items-start gap-2 rounded-md border border-accent/30 bg-accent/[0.06] px-3 py-2 text-[11px] leading-relaxed text-slate-400">
                <History className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                <span>
                  Saved trace to <span className="font-mono text-slate-300">{savedRun.target}</span> from{" "}
                  {formatDateTime(savedRun.created_at)} on {savedRun.device_name ?? "this router"}. Hops keep the
                  AS/organization labels captured at run time; run again to refresh them.
                </span>
              </div>
            ) : null}
            {result.resolved ? (
              <div className="flex items-start gap-2 rounded-md border border-line bg-panel2/50 px-3 py-2 text-[11px] leading-relaxed text-slate-400">
                <Globe2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
                <span>
                  Resolved <span className="font-mono text-slate-300">{result.resolved.hostname}</span> to{" "}
                  <span className="font-mono text-slate-300">{result.resolved.address}</span> on the NetPilot server,
                  then ran the {mode} from the router.
                </span>
              </div>
            ) : null}
            {Object.keys(summary).length ? (
              <div className="flex flex-wrap gap-2">
                {Object.entries(summary).map(([key, value]) => (
                  <span
                    key={key}
                    className="rounded-lg border border-line bg-panel2/70 px-2.5 py-1 font-mono text-[11px] text-slate-300"
                  >
                    <span className="text-slate-500">{key}:</span> {String(value)}
                  </span>
                ))}
              </div>
            ) : null}
            {rows.length ? (
              <TracerouteTable rows={rows} />
            ) : (
              <div className="flex items-center gap-2 rounded-md border border-line bg-[#060b16] px-4 py-4 text-xs text-slate-400">
                <Terminal className="h-4 w-4" /> The router returned no rows for this {mode}.
              </div>
            )}
          </div>
        ) : (
          <ErrorMessage message={result.error || "The router returned an error"} />
        )
      ) : null}

      {!result && !loading ? (
        <div className="flex items-center gap-2 rounded-md border border-dashed border-line px-4 py-6 text-xs text-slate-500">
          <Radar className="h-4 w-4" /> Run ping or traceroute to inspect reachability from this router.
        </div>
      ) : null}
    </div>
  );
}
