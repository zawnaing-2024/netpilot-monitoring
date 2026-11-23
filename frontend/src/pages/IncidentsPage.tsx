import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Eye, Radio, RefreshCw, Search, ShieldAlert } from "lucide-react";
import { api, ApiError, isAdmin, type Incident } from "../lib/api";
import { formatAgo, formatDateTime } from "../lib/format";
import { SeverityIcon } from "../components/AlertTable";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorMessage,
  LinkButton,
  LoadingBlock,
  PageHeader,
  SeverityBadge,
  type Tone,
} from "../components/ui";

type StatusFilter = "active" | "open" | "investigating" | "resolved" | "all";

const filters: { id: StatusFilter; label: string; query?: string }[] = [
  { id: "active", label: "Active", query: "open,investigating" },
  { id: "open", label: "Open", query: "open" },
  { id: "investigating", label: "Investigating", query: "investigating" },
  { id: "resolved", label: "Resolved", query: "resolved" },
  { id: "all", label: "All", query: undefined },
];

const incidentStatusTone: Record<string, Tone> = {
  open: "danger",
  investigating: "warning",
  resolved: "success",
};

export default function IncidentsPage() {
  const queryClient = useQueryClient();
  const canManage = isAdmin();
  const [filter, setFilter] = useState<StatusFilter>("active");
  const [error, setError] = useState<string | null>(null);

  const activeFilter = filters.find((entry) => entry.id === filter)!;

  const incidentsQuery = useQuery({
    queryKey: ["incidents", { filter }],
    queryFn: () => api.incidents.list(activeFilter.query),
    refetchInterval: 20000,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: Incident["status"] }) => api.incidents.update(id, status),
    onSuccess: () => {
      setError(null);
      queryClient.invalidateQueries({ queryKey: ["incidents"] });
      queryClient.invalidateQueries({ queryKey: ["incident"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Update failed"),
  });

  const incidents = incidentsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations"
        title="Incidents"
        description="Critical alerts automatically open an incident so the whole outage is tracked as one unit. Critical → incident → resolution."
        actions={
          <Button variant="ghost" onClick={() => incidentsQuery.refetch()} loading={incidentsQuery.isFetching}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        }
      />

      {error ? <ErrorMessage message={error} /> : null}
      {incidentsQuery.isError ? (
        <ErrorMessage
          message={incidentsQuery.error instanceof Error ? incidentsQuery.error.message : "Unable to load incidents"}
        />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-md border border-line bg-panel2 p-1">
          {filters.map((entry) => (
            <button
              key={entry.id}
              onClick={() => setFilter(entry.id)}
              className={`rounded px-3 py-1.5 text-xs font-medium transition ${
                filter === entry.id ? "bg-panel text-slate-100 shadow-card" : "text-slate-500 hover:text-slate-200"
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <span className="text-xs text-slate-500">{incidents.length} incident(s) · auto-refresh 20s</span>
      </div>

      {incidentsQuery.isLoading ? <LoadingBlock label="Loading incidents…" /> : null}

      {!incidentsQuery.isLoading && incidents.length === 0 ? (
        <Card>
          <EmptyState
            icon={CheckCircle2}
            title="No incidents in this view"
            description="Incidents open automatically when a critical alert fires — for example a device going unreachable or CPU staying in the critical band."
          />
        </Card>
      ) : null}

      <div className="space-y-3">
        {incidents.map((incident) => (
          <Card key={incident.id} className="overflow-hidden">
            <div className="flex flex-wrap items-start gap-4 px-5 py-4">
              <SeverityIcon severity={incident.severity} />
              <div className="min-w-[240px] flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] text-slate-600">INC-{incident.id}</span>
                  <Badge tone={incidentStatusTone[incident.status] ?? "muted"} dot>
                    {incident.status}
                  </Badge>
                  <SeverityBadge severity={incident.severity} />
                  <span className="text-[11px] text-slate-500">opened {formatAgo(incident.created_at)}</span>
                </div>
                <h3 className="mt-1.5 text-sm font-semibold text-slate-100">{incident.title}</h3>
                <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-slate-400">{incident.summary}</p>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <ShieldAlert className="h-3 w-3" /> {incident.alert_count} linked alert(s)
                  </span>
                  {incident.device_id ? (
                    <Link
                      to={`/devices/${incident.device_id}`}
                      className="text-slate-400 underline-offset-4 hover:text-accent hover:underline"
                    >
                      {incident.device_name ?? `Device ${incident.device_id}`}
                    </Link>
                  ) : null}
                  {incident.site_name ? <span>{incident.site_name}</span> : null}
                  {incident.resolved_at ? <span>resolved {formatDateTime(incident.resolved_at)}</span> : null}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <LinkButton to={`/incidents/${incident.id}`} size="sm" variant="ghost">
                  <Eye className="h-3.5 w-3.5" /> Timeline
                </LinkButton>
                {canManage && incident.status === "open" ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={updateMutation.isPending && updateMutation.variables?.id === incident.id}
                    onClick={() => updateMutation.mutate({ id: incident.id, status: "investigating" })}
                  >
                    <Radio className="h-3.5 w-3.5" /> Investigate
                  </Button>
                ) : null}
                {canManage ? (
                  incident.status !== "resolved" ? (
                    <Button
                      size="sm"
                      loading={updateMutation.isPending && updateMutation.variables?.id === incident.id}
                      onClick={() => updateMutation.mutate({ id: incident.id, status: "resolved" })}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Resolve
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={updateMutation.isPending && updateMutation.variables?.id === incident.id}
                      onClick={() => updateMutation.mutate({ id: incident.id, status: "open" })}
                    >
                      Reopen
                    </Button>
                  )
                ) : null}
                <LinkButton to="/troubleshoot" size="sm" variant="ghost">
                  <Search className="h-3.5 w-3.5 text-slate-500" /> Diagnose
                </LinkButton>
              </div>
            </div>
          </Card>
        ))}
      </div>

    </div>
  );
}
