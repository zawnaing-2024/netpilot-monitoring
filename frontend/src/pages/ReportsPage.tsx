import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, FileText, RefreshCw } from "lucide-react";
import { api, ApiError, type ReportDeviceRow } from "../lib/api";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorMessage,
  LoadingBlock,
  PageHeader,
  StatusDot,
} from "../components/ui";

const ranges = [
  { days: 1, label: "1 day" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
];

function localDay(offsetDays = -1) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function pct(value: number | null) {
  return value == null ? "—" : `${value.toFixed(2)}%`;
}

function ms(value: number | null) {
  return value == null ? "—" : `${value.toFixed(1)} ms`;
}

function lossTone(value: number | null) {
  if (value == null) return "muted" as const;
  if (value >= 50) return "danger" as const;
  if (value >= 10) return "warning" as const;
  return "success" as const;
}

export default function ReportsPage() {
  const [day, setDay] = useState(localDay(-1));
  const [days, setDays] = useState(1);

  const reportQuery = useQuery({
    queryKey: ["report", day, days],
    queryFn: () => api.reports.daily(day, days),
  });

  const download = useMutation({
    mutationFn: () => api.reports.downloadCsv(day, days),
  });
  const downloadAlerts = useMutation({
    mutationFn: () => api.reports.downloadAlertsCsv(day, days),
  });

  const report = reportQuery.data;
  const totals = report?.totals;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Intelligence"
        title="Reports"
        description="Upstream packet loss, latency, alert activity and interface state per router. Day boundaries are UTC. Scheduled delivery is configured in Settings."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" onClick={() => reportQuery.refetch()} loading={reportQuery.isFetching}>
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
            <Button onClick={() => download.mutate()} loading={download.isPending}>
              <Download className="h-4 w-4" /> Download CSV
            </Button>
            <Button
              variant="secondary"
              onClick={() => downloadAlerts.mutate()}
              loading={downloadAlerts.isPending}
              title="Export the alerts opened in this range with status, severity and resolution time"
            >
              <Download className="h-4 w-4" /> Alert history CSV
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
          Start day
          <input
            type="date"
            value={day}
            onChange={(event) => setDay(event.target.value)}
            className="mt-1 block rounded-md border border-line bg-panel px-3 py-1.5 text-xs text-slate-200"
          />
        </label>
        <div className="flex gap-1 rounded-md border border-line bg-panel2 p-1">
          {ranges.map((range) => (
            <button
              key={range.days}
              onClick={() => setDays(range.days)}
              className={`rounded px-3 py-1.5 text-xs font-medium transition ${
                days === range.days ? "bg-panel text-slate-100 shadow-card" : "text-slate-500 hover:text-slate-200"
              }`}
            >
              {range.label}
            </button>
          ))}
        </div>
        {report ? (
          <span className="text-[11px] text-slate-500">
            Generated {new Date(report.generated_at).toLocaleString()}
          </span>
        ) : null}
      </div>

      {reportQuery.isError ? (
        <ErrorMessage
          message={reportQuery.error instanceof Error ? reportQuery.error.message : "Could not build the report"}
        />
      ) : null}
      {download.isError ? (
        <ErrorMessage message={download.error instanceof ApiError ? download.error.detail : "Download failed"} />
      ) : null}
      {downloadAlerts.isError ? (
        <ErrorMessage
          message={downloadAlerts.error instanceof ApiError ? downloadAlerts.error.detail : "Alert download failed"}
        />
      ) : null}
      {reportQuery.isLoading ? <LoadingBlock label="Building report…" /> : null}

      {totals ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { label: "Routers reporting", value: `${totals.reporting_devices}/${totals.devices}`, hint: `${totals.probes} probes` },
            { label: "Packet loss", value: pct(totals.loss_pct), hint: `${totals.lost} lost of ${totals.sent}` },
            { label: "Alerts opened", value: String(totals.alerts_opened), hint: `${totals.critical_alerts} critical` },
            { label: "Interfaces down", value: String(totals.interfaces_down), hint: "current state" },
          ].map((item) => (
            <Card key={item.label} className="p-4">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{item.label}</p>
              <p className="mt-1 text-2xl font-semibold text-slate-100">{item.value}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">{item.hint}</p>
            </Card>
          ))}
        </div>
      ) : null}

      {report && report.devices.length ? (
        <Card className="overflow-hidden">
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-slate-400" /> Per-router summary
              </span>
            }
            subtitle="Worst target shows the upstream probe with the highest packet loss for the period."
            actions={
              totals?.worst_loss_device ? (
                <Badge tone="warning">
                  worst: {totals.worst_loss_device} · {pct(totals.worst_loss_pct)}
                </Badge>
              ) : null
            }
          />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-xs">
              <thead className="border-y border-line bg-panel2/50 text-[10px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Router</th>
                  <th className="px-3 py-2 font-medium">Site</th>
                  <th className="px-3 py-2 font-medium">Probes</th>
                  <th className="px-3 py-2 font-medium">Loss</th>
                  <th className="px-3 py-2 font-medium">Avg RTT</th>
                  <th className="px-3 py-2 font-medium">Peak RTT</th>
                  <th className="px-3 py-2 font-medium">Worst target</th>
                  <th className="px-3 py-2 font-medium">Alerts</th>
                  <th className="px-3 py-2 font-medium">Fiber</th>
                  <th className="px-3 py-2 font-medium">Down if.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/40">
                {report.devices.map((row: ReportDeviceRow) => (
                  <tr key={row.device_id} className="hover:bg-panel2/40">
                    <td className="px-4 py-2.5">
                      <Link to={`/devices/${row.device_id}`} className="flex items-center gap-2 font-medium text-slate-200 hover:text-accent">
                        <StatusDot status={row.status} />
                        {row.device}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 text-slate-400">{row.site ?? "—"}</td>
                    <td className="px-3 py-2.5 font-mono text-slate-400">{row.probes}</td>
                    <td className="px-3 py-2.5">
                      <Badge tone={lossTone(row.loss_pct)}>{pct(row.loss_pct)}</Badge>
                    </td>
                    <td className="px-3 py-2.5 text-slate-300">{ms(row.avg_rtt_ms)}</td>
                    <td className="px-3 py-2.5 text-slate-400">{ms(row.peak_rtt_ms)}</td>
                    <td className="max-w-[220px] px-3 py-2.5">
                      {row.worst_target ? (
                        <>
                          <p className="truncate font-mono text-[11px] text-slate-300">{row.worst_target}</p>
                          <p className="text-[10px] text-slate-500">
                            {pct(row.worst_loss_pct)} · {ms(row.worst_rtt_ms)}
                          </p>
                        </>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="text-slate-300">{row.alerts_opened}</span>
                      {row.critical_alerts ? (
                        <span className="ml-1 text-[10px] text-rose-300">{row.critical_alerts} crit</span>
                      ) : null}
                      {row.open_alerts ? (
                        <p className="text-[10px] text-slate-500">{row.open_alerts} open now</p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 text-slate-400">{row.fiber_alerts || "—"}</td>
                    <td className="px-3 py-2.5">
                      {row.interfaces_down ? (
                        <Badge tone="warning">{row.interfaces_down}</Badge>
                      ) : (
                        <span className="text-slate-600">0</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {report && !report.devices.length ? (
        <Card>
          <EmptyState icon={FileText} title="No routers in this report" description="Add devices first, then generate a report." />
        </Card>
      ) : null}
    </div>
  );
}
