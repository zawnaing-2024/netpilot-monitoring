import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, History, RefreshCw, Route } from "lucide-react";
import { api } from "../lib/api";
import { formatAgo } from "../lib/format";
import { SavedTraceList } from "../components/SavedTraceList";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorMessage,
  LinkButton,
  LoadingBlock,
  StatusBadge,
} from "../components/ui";

const SEVERITIES = ["all", "error", "warning", "info"] as const;

export default function DeviceLogsPage() {
  const params = useParams();
  const id = Number(params.id);
  const [severity, setSeverity] = useState<(typeof SEVERITIES)[number]>("all");

  const deviceQuery = useQuery({
    queryKey: ["device", id],
    queryFn: () => api.devices.get(id),
    enabled: Number.isFinite(id) && id > 0,
    refetchInterval: 10000,
  });
  const device = deviceQuery.data;

  const logsQuery = useQuery({
    queryKey: ["device-logs", id, "page"],
    queryFn: () => api.devices.logs(id, undefined, 500),
    enabled: !!device,
    refetchInterval: 30000,
  });
  const tracesQuery = useQuery({
    queryKey: ["traceroutes", id, "logs"],
    queryFn: () => api.automation.traceroutes({ device_id: id, limit: 8 }),
    enabled: !!device,
    staleTime: 15000,
  });

  if (deviceQuery.isLoading) return <LoadingBlock label="Loading device logs…" />;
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

  const entries = (logsQuery.data ?? []).filter(
    (entry) => severity === "all" || entry.severity === severity
  );

  return (
    <div className="space-y-6">
      <Link
        to={`/devices/${device.id}`}
        className="inline-flex items-center gap-1 text-xs text-slate-500 transition hover:text-slate-300"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> {device.name}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Device logs</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>{device.identity || device.name}</span>
            <StatusBadge status={device.status} />
            <span>· newest first · latest 500 entries</span>
          </p>
        </div>
        <Button
          variant="ghost"
          onClick={() => {
            logsQuery.refetch();
            tracesQuery.refetch();
          }}
          loading={logsQuery.isFetching || tracesQuery.isFetching}
        >
          <RefreshCw className="h-4 w-4" /> Refresh
        </Button>
      </div>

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
            <p className="py-4 text-center text-xs text-slate-500">Loading saved traces…</p>
          ) : tracesQuery.data?.length ? (
            <SavedTraceList runs={tracesQuery.data} />
          ) : (
            <div className="flex items-start gap-2 rounded-md border border-dashed border-line px-4 py-4 text-xs text-slate-500">
              <Route className="mt-0.5 h-4 w-4" />
              <span>
                No saved traceroutes yet. Run one from Diagnostics on the device page and the path's networks will
                appear here.
              </span>
            </div>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Log entries"
          subtitle={`${entries.length} shown · auto-refresh every 30s`}
          actions={
            <div className="flex items-center gap-1 rounded-md border border-line/70 bg-panel2/50 p-1">
              {SEVERITIES.map((value) => (
                <button
                  key={value}
                  onClick={() => setSeverity(value)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] capitalize transition ${
                    severity === value ? "bg-white/[0.08] text-white" : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {value}
                </button>
              ))}
            </div>
          }
        />
        <div className="divide-y divide-line/40">
          {entries.map((entry) => (
            <div key={entry.id} className="flex flex-wrap items-start gap-3 px-5 py-3">
              <Badge tone={entry.severity === "error" ? "danger" : entry.severity === "warning" ? "warning" : "muted"}>
                {entry.severity}
              </Badge>
              <div className="min-w-0 flex-1">
                <p className="text-xs text-slate-300">{entry.message}</p>
                <p className="mt-0.5 font-mono text-[10px] text-slate-600">
                  {entry.time} · {entry.topic}
                </p>
              </div>
              <span className="text-[10px] text-slate-600">{formatAgo(entry.received_at)}</span>
            </div>
          ))}
          {logsQuery.isLoading ? (
            <p className="px-5 py-10 text-center text-xs text-slate-500">Loading logs…</p>
          ) : entries.length === 0 ? (
            <p className="px-5 py-10 text-center text-xs text-slate-500">
              {severity === "all" ? "No log entries collected yet." : `No ${severity} entries.`}
            </p>
          ) : null}
        </div>
      </Card>
    </div>
  );
}
