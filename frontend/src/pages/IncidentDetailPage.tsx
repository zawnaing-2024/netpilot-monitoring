import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Radio,
  Search,
  ShieldAlert,
  RefreshCw,
} from "lucide-react";
import clsx from "clsx";
import { api, ApiError, isAdmin, type Alert, type Incident } from "../lib/api";
import { usePermissions } from "../lib/permissions";
import { formatAgo, formatDateTime } from "../lib/format";
import { SeverityIcon } from "../components/AlertTable";
import {
  AlertStatusBadge,
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorMessage,
  LinkButton,
  LoadingBlock,
  SeverityBadge,
  type Tone,
} from "../components/ui";

const statusTone: Record<string, Tone> = {
  open: "danger",
  investigating: "warning",
  resolved: "success",
};

type TimelineEntry = {
  at: string;
  tone: Tone;
  title: string;
  detail?: string;
};

function buildTimeline(incident: Incident): TimelineEntry[] {
  const entries: TimelineEntry[] = [
    {
      at: incident.created_at,
      tone: "danger",
      title: "Incident opened",
      detail: incident.summary,
    },
  ];
  for (const alert of incident.alerts ?? []) {
    entries.push({
      at: alert.created_at,
      tone: alert.severity === "critical" ? "danger" : alert.severity === "warning" ? "warning" : "muted",
      title: `Alert opened · ${alert.rule.replace(/_/g, " ")}`,
      detail: alert.message,
    });
    if (alert.acknowledged_at) {
      entries.push({
        at: alert.acknowledged_at,
        tone: "warning",
        title: `Acknowledged · ${alert.title}`,
        detail: "An operator claimed this alert.",
      });
    }
    if (alert.resolved_at) {
      entries.push({
        at: alert.resolved_at,
        tone: "success",
        title: `Alert resolved · ${alert.title}`,
        detail: "The triggering condition cleared.",
      });
    }
  }
  if (incident.resolved_at) {
    entries.push({
      at: incident.resolved_at,
      tone: "success",
      title: "Incident resolved",
      detail: "All linked alerts were closed.",
    });
  }
  return entries
    .filter((entry) => Boolean(entry.at))
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
}

const toneDot: Record<string, string> = {
  danger: "border-rose-500/60 bg-rose-500/20",
  warning: "border-amber-400/60 bg-amber-400/20",
  success: "border-emerald-500/60 bg-emerald-500/20",
  accent: "border-accent/60 bg-accent/20",
  muted: "border-slate-600 bg-slate-700/40",
};

export default function IncidentDetailPage() {
  const { id } = useParams();
  const incidentId = Number(id);
  const queryClient = useQueryClient();
  const canManage = isAdmin();
  const { permissions } = usePermissions();
  const canHandleAlerts = permissions.alerts_manage;

  const incidentQuery = useQuery({
    queryKey: ["incident", incidentId],
    queryFn: () => api.incidents.get(incidentId),
    enabled: Number.isFinite(incidentId),
    refetchInterval: 20000,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["incident", incidentId] });
    queryClient.invalidateQueries({ queryKey: ["incidents"] });
    queryClient.invalidateQueries({ queryKey: ["alerts"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const updateMutation = useMutation({
    mutationFn: (status: Incident["status"]) => api.incidents.update(incidentId, status),
    onSuccess: invalidate,
  });

  const alertMutation = useMutation({
    mutationFn: ({ alert, action }: { alert: Alert; action: "ack" | "resolve" }) =>
      action === "ack" ? api.alerts.acknowledge(alert.id) : api.alerts.resolve(alert.id),
    onSuccess: invalidate,
  });

  const incident = incidentQuery.data;
  const actionError =
    updateMutation.error instanceof ApiError
      ? updateMutation.error.detail
      : alertMutation.error instanceof ApiError
        ? alertMutation.error.detail
        : null;

  if (incidentQuery.isLoading) return <LoadingBlock label="Loading incident…" />;

  if (!incident) {
    return (
      <Card className="p-6">
        <ErrorMessage
          message={
            incidentQuery.error instanceof Error ? incidentQuery.error.message : "This incident could not be loaded."
          }
        />
        <LinkButton to="/incidents" variant="ghost" className="mt-3">
          <ArrowLeft className="h-4 w-4" /> Back to incidents
        </LinkButton>
      </Card>
    );
  }

  const timeline = buildTimeline(incident);
  const alerts = incident.alerts ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start gap-3">
        <Link
          to="/incidents"
          className="mt-1 inline-flex items-center gap-1 rounded-md border border-line bg-panel px-2 py-1.5 text-xs text-slate-400 transition hover:bg-panel2 hover:text-slate-100"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Incidents
        </Link>
        <div className="min-w-[260px] flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] text-slate-600">INC-{incident.id}</span>
            <Badge tone={statusTone[incident.status] ?? "muted"} dot>
              {incident.status}
            </Badge>
            <SeverityBadge severity={incident.severity} />
            <span className="text-[11px] text-slate-500">opened {formatAgo(incident.created_at)}</span>
          </div>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-slate-100">{incident.title}</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            {incident.site_name ?? "network"}
            {incident.device_name ? ` · ${incident.device_name}` : ""} · {alerts.length} linked alerts
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => incidentQuery.refetch()}
            loading={incidentQuery.isFetching}
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
          {canManage && incident.status === "open" ? (
            <Button
              size="sm"
              variant="secondary"
              loading={updateMutation.isPending && updateMutation.variables === "investigating"}
              onClick={() => updateMutation.mutate("investigating")}
            >
              <Radio className="h-3.5 w-3.5" /> Investigate
            </Button>
          ) : null}
          {canManage ? (
            incident.status !== "resolved" ? (
              <Button
                size="sm"
                loading={updateMutation.isPending && updateMutation.variables === "resolved"}
                onClick={() => updateMutation.mutate("resolved")}
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> Resolve incident
              </Button>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                loading={updateMutation.isPending && updateMutation.variables === "open"}
                onClick={() => updateMutation.mutate("open")}
              >
                Reopen
              </Button>
            )
          ) : null}
          {incident.device_id ? (
            <LinkButton to={`/devices/${incident.device_id}/dashboard`} size="sm" variant="ghost">
              <ArrowUpRight className="h-3.5 w-3.5" /> Router dashboard
            </LinkButton>
          ) : null}
          <LinkButton to="/troubleshoot" size="sm" variant="ghost">
            <Search className="h-3.5 w-3.5" /> Diagnose
          </LinkButton>
        </div>
      </div>

      {actionError ? <ErrorMessage message={actionError} /> : null}

      <Card className="px-5 py-4">
        <p className="text-xs leading-relaxed text-slate-300">{incident.summary}</p>
        {incident.device_id ? (
          <Link
            to={`/devices/${incident.device_id}`}
            className="mt-2 inline-flex items-center gap-1 text-[11px] text-accent hover:underline"
          >
            Open {incident.device_name ?? "device"} <ArrowUpRight className="h-3 w-3" />
          </Link>
        ) : null}
      </Card>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        <Card>
          <CardHeader title="Timeline" subtitle="Oldest first — alerts, acknowledgements and resolutions." />
          <div className="px-5 py-4">
            {timeline.length ? (
              <ol className="relative space-y-4 border-l border-line/70 pl-4">
                {timeline.map((entry, index) => (
                  <li key={`${entry.at}-${index}`} className="relative">
                    <span
                      className={clsx(
                        "absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border",
                        toneDot[entry.tone] ?? toneDot.muted
                      )}
                    />
                    <p className="text-[11px] text-slate-500">{formatDateTime(entry.at)}</p>
                    <p className="text-xs font-medium text-slate-200">{entry.title}</p>
                    {entry.detail ? (
                      <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-slate-500">{entry.detail}</p>
                    ) : null}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-xs text-slate-500">No timeline events yet.</p>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-slate-400" /> Linked alerts
              </span>
            }
            subtitle="Acknowledge to claim an alert, resolve when the condition clears."
          />
          <div className="divide-y divide-line/40">
            {alerts.map((alert) => (
              <div key={alert.id} className="px-4 py-3">
                <div className="flex items-start gap-2.5">
                  <SeverityIcon severity={alert.severity} />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-slate-200">{alert.title}</p>
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-slate-500">{alert.message}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                      <AlertStatusBadge status={alert.status} />
                      <span className="font-mono">{alert.rule}</span>
                      <span>seen {formatAgo(alert.last_seen_at)}</span>
                    </div>
                  </div>
                </div>
                {canHandleAlerts && alert.status !== "resolved" ? (
                  <div className="mt-2 flex items-center gap-1.5 pl-8">
                    {alert.status === "open" ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={alertMutation.isPending && alertMutation.variables?.alert.id === alert.id}
                        onClick={() => alertMutation.mutate({ alert, action: "ack" })}
                      >
                        Acknowledge
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={alertMutation.isPending && alertMutation.variables?.alert.id === alert.id}
                      onClick={() => alertMutation.mutate({ alert, action: "resolve" })}
                    >
                      Resolve
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
            {!alerts.length ? (
              <p className="px-4 py-6 text-center text-xs text-slate-500">No alerts linked to this incident.</p>
            ) : null}
          </div>
        </Card>
      </div>
    </div>
  );
}
