import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BellRing, CheckCircle2, RefreshCw, Search, ShieldAlert } from "lucide-react";
import { api } from "../lib/api";
import { AlertTable } from "../components/AlertTable";
import {
  Button,
  Card,
  CardHeader,
  ErrorMessage,
  LinkButton,
  LoadingBlock,
  PageHeader,
  Select,
  StatCard,
} from "../components/ui";

type StatusFilter = "active" | "open" | "acknowledged" | "suppressed" | "resolved" | "all";

const statusTabs: { id: StatusFilter; label: string; query?: string }[] = [
  { id: "active", label: "Active", query: "open,acknowledged" },
  { id: "open", label: "Open", query: "open" },
  { id: "acknowledged", label: "Acknowledged", query: "acknowledged" },
  { id: "suppressed", label: "Suppressed", query: "suppressed" },
  { id: "resolved", label: "Resolved", query: "resolved" },
  { id: "all", label: "All", query: undefined },
];

export default function AlertsPage() {
  const [status, setStatus] = useState<StatusFilter>("active");
  const [severity, setSeverity] = useState("");

  const activeTab = statusTabs.find((tab) => tab.id === status)!;

  const alertsQuery = useQuery({
    queryKey: ["alerts", { status, severity }],
    queryFn: () =>
      api.alerts.list({
        status: activeTab.query,
        severity: severity || undefined,
        limit: 300,
      }),
    refetchInterval: 15000,
  });

  const alerts = alertsQuery.data ?? [];
  const counts = useMemo(
    () => ({
      open: alerts.filter((alert) => alert.status === "open").length,
      acknowledged: alerts.filter((alert) => alert.status === "acknowledged").length,
      critical: alerts.filter((alert) => alert.severity === "critical" && alert.status !== "resolved").length,
    }),
    [alerts]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations"
        title="Alerts"
        description="Threshold-based alerts from MikroTik telemetry. Acknowledge to claim an alert, resolve when the condition clears."
        actions={
          <>
            <Button variant="ghost" onClick={() => alertsQuery.refetch()} loading={alertsQuery.isFetching}>
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
            <LinkButton to="/troubleshoot">
              <Search className="h-4 w-4" /> Investigate
            </LinkButton>
          </>
        }
      />

      {alertsQuery.isLoading ? <LoadingBlock label="Loading alerts…" /> : null}
      {alertsQuery.isError ? (
        <ErrorMessage message={alertsQuery.error instanceof Error ? alertsQuery.error.message : "Unable to load alerts"} />
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          label="Open"
          value={counts.open}
          hint="Awaiting acknowledgement"
          icon={BellRing}
          tone={counts.open ? "warning" : "default"}
        />
        <StatCard
          label="Acknowledged"
          value={counts.acknowledged}
          hint="Claimed and in progress"
          icon={CheckCircle2}
          tone={counts.acknowledged ? "info" : "default"}
        />
        <StatCard
          label="Critical active"
          value={counts.critical}
          hint={counts.critical ? "Needs immediate attention" : "No critical alerts"}
          icon={ShieldAlert}
          tone={counts.critical ? "danger" : "default"}
        />
      </div>

      <Card>
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <BellRing className="h-4 w-4 text-slate-500" /> Alert feed
            </span>
          }
          subtitle={`${alerts.length} alert(s) in this view · auto-refresh 15s`}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1 rounded-md border border-line bg-panel2 p-1">
                {statusTabs.map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setStatus(tab.id)}
                    className={`rounded px-2.5 py-1 text-[11px] font-medium transition ${
                      status === tab.id ? "bg-panel text-slate-100 shadow-card" : "text-slate-500 hover:text-slate-200"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <Select className="w-36" value={severity} onChange={(event) => setSeverity(event.target.value)}>
                <option value="">Any severity</option>
                <option value="critical">Critical</option>
                <option value="warning">Warning</option>
                <option value="info">Info</option>
              </Select>
            </div>
          }
        />
        <AlertTable alerts={alerts} />
      </Card>
    </div>
  );
}
