import { Link } from "react-router-dom";
import { Check, CheckCheck, ShieldAlert } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type Alert } from "../lib/api";
import { usePermissions } from "../lib/permissions";
import { AlertStatusBadge, Badge, Button, EmptyState, ErrorMessage, SeverityBadge } from "./ui";
import { formatAgo } from "../lib/format";
import { useState } from "react";

export function AlertTable({
  alerts,
  showDevice = true,
  emptyTitle = "No alerts",
  emptyDescription = "Alerts appear here when thresholds are crossed or a device stops responding.",
}: {
  alerts: Alert[];
  showDevice?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const { permissions } = usePermissions();
  const canManage = permissions.alerts_manage;

  const mutation = useMutation({
    mutationFn: ({ id, action }: { id: number; action: "acknowledge" | "resolve" }) =>
      action === "acknowledge" ? api.alerts.acknowledge(id) : api.alerts.resolve(id),
    onSuccess: () => {
      setError(null);
      queryClient.invalidateQueries({ queryKey: ["alerts"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["incidents"] });
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Action failed"),
  });

  if (!alerts.length) {
    return <EmptyState icon={CheckCheck} title={emptyTitle} description={emptyDescription} />;
  }

  return (
    <div>
      {error ? <ErrorMessage message={error} className="mx-5 mt-4" /> : null}
      <div className="overflow-x-auto">
        <table className="table-base">
          <thead>
            <tr>
              <th>Severity</th>
              <th>Alert</th>
              {showDevice ? <th>Device</th> : null}
              <th>Status</th>
              <th>Last seen</th>
              {canManage ? <th className="text-right">Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {alerts.map((alert) => (
              <tr key={alert.id}>
                <td>
                  <SeverityBadge severity={alert.severity} />
                </td>
                <td>
                  <p className="font-medium text-slate-200">{alert.title}</p>
                  <p className="mt-0.5 max-w-xl text-xs text-slate-500">{alert.message}</p>
                  <p className="mt-0.5 font-mono text-[10px] uppercase tracking-wide text-slate-600">{alert.rule}</p>
                </td>
                {showDevice ? (
                  <td>
                    {alert.device_id ? (
                      <Link
                        to={`/devices/${alert.device_id}`}
                        className="text-sm text-slate-300 underline-offset-4 hover:text-accent hover:underline"
                      >
                        {alert.device_name ?? `Device ${alert.device_id}`}
                      </Link>
                    ) : (
                      <span className="text-xs text-slate-500">—</span>
                    )}
                    <p className="text-[11px] text-slate-600">{alert.site_name ?? ""}</p>
                  </td>
                ) : null}
                <td>
                  <AlertStatusBadge status={alert.status} />
                </td>
                <td className="text-xs text-slate-400">{formatAgo(alert.last_seen_at)}</td>
                {canManage ? (
                  <td>
                    <div className="flex justify-end gap-1.5">
                      {alert.status === "open" ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={mutation.isPending && mutation.variables?.id === alert.id}
                          onClick={() => mutation.mutate({ id: alert.id, action: "acknowledge" })}
                        >
                          <Check className="h-3.5 w-3.5" /> Ack
                        </Button>
                      ) : null}
                      {alert.status !== "resolved" ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={mutation.isPending && mutation.variables?.id === alert.id}
                          onClick={() => mutation.mutate({ id: alert.id, action: "resolve" })}
                        >
                          Resolve
                        </Button>
                      ) : (
                        <span className="text-[11px] text-slate-600">resolved</span>
                      )}
                    </div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function SeverityIcon({ severity }: { severity: string }) {
  const tone =
    severity === "critical"
      ? "text-rose-400 bg-rose-500/10 border-rose-500/20"
      : severity === "warning"
        ? "text-amber-300 bg-amber-500/10 border-amber-500/20"
        : "text-cyan-300 bg-cyan-500/10 border-cyan-500/20";
  return (
    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${tone}`}>
      <ShieldAlert className="h-4 w-4" />
    </span>
  );
}
