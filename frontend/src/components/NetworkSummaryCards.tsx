import { BellRing, Cable, Route, ScrollText, ShieldCheck } from "lucide-react";
import { StatCard } from "./ui";

const countFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

export type NetworkSummaryData = {
  nat?: {
    total: number;
    enabled: number;
    actions?: Record<string, number>;
  } | null;
  routing?: {
    total: number;
    active: number;
    protocols?: Record<string, number>;
  } | null;
  interfaces?: {
    total: number;
    up: number;
    down: number;
    fiber?: number;
  } | null;
  logs?: {
    total: number;
    warning: number;
    error: number;
    window?: string;
  } | null;
  alerts?: {
    open: number;
    critical: number;
    acknowledged?: number;
  } | null;
};

function mix(entries: Record<string, number> | undefined) {
  return (
    Object.entries(entries ?? {})
      .map(([key, count]) => `${key} ${count}`)
      .join(" · ") || "none"
  );
}

export function NetworkSummaryCards({ nat, routing, interfaces, logs, alerts }: NetworkSummaryData) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <StatCard
        label="NAT rules"
        value={nat ? countFormatter.format(nat.total) : "—"}
        hint={nat ? `${nat.enabled} enabled · ${mix(nat.actions)}` : "collecting NAT tables"}
        icon={ShieldCheck}
        tone={nat && nat.total ? "info" : "default"}
      />
      <StatCard
        label="Routing table"
        value={routing ? countFormatter.format(routing.total) : "—"}
        hint={routing ? `${routing.active} active · ${mix(routing.protocols)}` : "syncing route summaries"}
        icon={Route}
      />
      <StatCard
        label="Interfaces"
        value={interfaces ? `${interfaces.up}/${interfaces.total}` : "—"}
        hint={
          interfaces
            ? `${interfaces.down} down · ${interfaces.fiber ?? 0} fiber module${interfaces.fiber === 1 ? "" : "s"}`
            : "reading interface state"
        }
        icon={Cable}
        tone={interfaces && interfaces.down ? "warning" : interfaces ? "success" : "default"}
      />
      <StatCard
        label="Logs"
        value={logs ? countFormatter.format(logs.total) : "—"}
        hint={
          logs
            ? `${logs.warning} warning · ${logs.error} error${logs.window ? ` · ${logs.window}` : ""}`
            : "loading log entries"
        }
        icon={ScrollText}
        tone={logs?.error ? "danger" : logs?.warning ? "warning" : "default"}
      />
      <StatCard
        label="Alerts"
        value={alerts ? countFormatter.format(alerts.open) : "—"}
        hint={
          alerts
            ? alerts.open
              ? `${alerts.critical} critical${alerts.acknowledged ? ` · ${alerts.acknowledged} acknowledged` : ""}`
              : "No open alerts"
            : "loading alerts"
        }
        icon={BellRing}
        tone={alerts?.critical ? "danger" : alerts?.open ? "warning" : alerts ? "success" : "default"}
      />
    </div>
  );
}
