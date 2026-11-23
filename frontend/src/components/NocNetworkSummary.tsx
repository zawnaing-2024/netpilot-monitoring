import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Cable, Network, Route } from "lucide-react";
import { api, type DeviceNetworkSummary, type RouteSummary } from "../lib/api";
import { formatAgo, formatBytes } from "../lib/format";
import { Card, CardHeader, EmptyState, ErrorMessage, LoadingBlock, StatusDot } from "./ui";

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const count = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

function protocolLabel(routes: RouteSummary) {
  const entries = Object.entries(routes.protocols ?? {}).filter(([, value]) => value);
  if (entries.length === 0) return "—";
  return entries
    .sort((left, right) => right[1] - left[1])
    .slice(0, 3)
    .map(([name, value]) => `${name} ${count.format(value)}`)
    .join(" · ");
}

function RouterCell({ device }: { device: DeviceNetworkSummary }) {
  return (
    <td>
      <div className="flex items-center gap-1.5">
        <StatusDot status={device.status} />
        <span className="max-w-[130px] truncate font-medium text-slate-200" title={device.name}>
          {device.name}
        </span>
      </div>
      <p className="mt-0.5 max-w-[150px] truncate text-[10px] text-slate-500" title={device.site_name ?? "No site"}>
        {device.site_name ?? "No site"}
      </p>
    </td>
  );
}

function SummaryTable({
  icon: Icon,
  title,
  hint,
  headers,
  rows,
  className,
}: {
  icon: typeof Route;
  title: string;
  hint: string;
  headers: string[];
  rows: ReactNode[];
  className?: string;
}) {
  return (
    <section className={`min-w-0 ${className ?? ""}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
          <Icon className="h-3.5 w-3.5 text-slate-600" />
          {title}
        </h3>
        <span className="text-[10px] text-slate-600">{hint}</span>
      </div>
      <div className="overflow-x-auto rounded-md border border-line/60">
        <table className="table-base min-w-[360px] text-[11px] [&_td]:px-2.5 [&_th]:px-2.5">
          <thead>
            <tr>
              <th>Router</th>
              {headers.map((header) => (
                <th key={header} className="text-right">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{rows}</tbody>
        </table>
      </div>
    </section>
  );
}

function NetworkSummaryTables({ devices, scope = "fleet" }: { devices: DeviceNetworkSummary[]; scope?: "fleet" | "router" }) {
  const routeHint = scope === "fleet" ? "routes per router" : "this router";
  const natHint = scope === "fleet" ? "rules per router" : "this router";
  const ifaceHint = scope === "fleet" ? "ports per router" : "this router";
  return (
    <div className="grid grid-cols-1 gap-x-6 gap-y-5 px-5 py-4 xl:grid-cols-2">
      <SummaryTable
        icon={Route}
        title="Routing table"
        hint={routeHint}
        headers={["Total", "Active", "Static", "Conn", "Dyn"]}
        rows={devices.map((device) => (
          <tr key={device.device_id}>
            <RouterCell device={device} />
            <td
              className="text-right tabular-nums text-slate-300"
              title={[
                device.route_summary_at ? `Synced ${formatAgo(device.route_summary_at)}` : "No route snapshot yet",
                `Protocols: ${protocolLabel(device.routes)}`,
              ].join(" · ")}
            >
              {count.format(device.routes.total ?? 0)}
            </td>
            <td className="text-right tabular-nums text-emerald-300">{count.format(device.routes.active ?? 0)}</td>
            <td className="text-right tabular-nums text-slate-300">{count.format(device.routes.static ?? 0)}</td>
            <td className="text-right tabular-nums text-slate-300">{count.format(device.routes.connected ?? 0)}</td>
            <td className="text-right tabular-nums text-slate-300">{count.format(device.routes.dynamic ?? 0)}</td>
          </tr>
        ))}
      />

      <SummaryTable
        icon={Network}
        title="NAT table"
        hint={natHint}
        headers={["Rules", "On", "Dyn", "Packets", "Traffic"]}
        rows={devices.map((device) => (
          <tr key={device.device_id}>
            <RouterCell device={device} />
            <td
              className="text-right tabular-nums text-slate-300"
              title={Object.entries(device.nat.actions)
                .map(([action, value]) => `${action} ${value}`)
                .join(" · ") || "No NAT rules collected"}
            >
              {count.format(device.nat.total)}
            </td>
            <td className="text-right tabular-nums text-emerald-300">{count.format(device.nat.enabled)}</td>
            <td className="text-right tabular-nums text-slate-300">{count.format(device.nat.dynamic)}</td>
            <td className="text-right tabular-nums text-slate-300">{compact.format(device.nat.packets)}</td>
            <td className="text-right tabular-nums text-slate-300">{formatBytes(device.nat.bytes)}</td>
          </tr>
        ))}
      />

      <SummaryTable
        icon={Cable}
        title="Interface status"
        hint={ifaceHint}
        className="xl:col-span-2"
        headers={["Total", "Up", "Down", "Off", "Fiber", "Err / drop"]}
        rows={devices.map((device) => (
          <tr key={device.device_id}>
            <RouterCell device={device} />
            <td className="text-right tabular-nums text-slate-300">{count.format(device.interfaces.total)}</td>
            <td className="text-right tabular-nums text-emerald-300">{count.format(device.interfaces.up)}</td>
            <td className={`text-right tabular-nums ${device.interfaces.down > 0 ? "text-rose-300" : "text-slate-300"}`}>
              {count.format(device.interfaces.down)}
            </td>
            <td className="text-right tabular-nums text-slate-500">{count.format(device.interfaces.disabled)}</td>
            <td className="text-right tabular-nums text-slate-300">{count.format(device.interfaces.fiber)}</td>
            <td
              className={`text-right tabular-nums ${device.interfaces.errors + device.interfaces.drops > 0 ? "text-amber-300" : "text-slate-300"}`}
            >
              {count.format(device.interfaces.errors)} / {count.format(device.interfaces.drops)}
            </td>
          </tr>
        ))}
      />
    </div>
  );
}

export function RouterNetworkSummary({ deviceId }: { deviceId: number }) {
  const query = useQuery({
    queryKey: ["network-overview", "noc"],
    queryFn: () => api.devices.networkOverview(),
    refetchInterval: 60000,
  });
  const device = query.data?.devices.find((item) => item.device_id === deviceId);

  return (
    <Card className="min-w-0">
      <CardHeader
        title="Network summary"
        subtitle="This router's routing table, NAT rules and interface state, using the same snapshot as the NOC board."
        actions={
          query.data ? (
            <span className="text-[11px] text-slate-500">snapshot {formatAgo(query.data.generated_at)}</span>
          ) : null
        }
      />

      {query.isLoading ? <LoadingBlock label="Loading routing, NAT and interface summaries…" /> : null}
      {query.isError ? (
        <div className="px-5 py-4">
          <ErrorMessage
            message={query.error instanceof Error ? query.error.message : "Could not load the network summary."}
          />
        </div>
      ) : null}

      {query.data && !device ? (
        <EmptyState
          icon={Network}
          title="No network snapshot yet"
          description="This router has not reported routing, NAT or interface summaries since the last snapshot."
        />
      ) : null}

      {device ? <NetworkSummaryTables devices={[device]} scope="router" /> : null}
    </Card>
  );
}

export function NocNetworkSummary() {
  const query = useQuery({
    queryKey: ["network-overview", "noc"],
    queryFn: () => api.devices.networkOverview(),
    refetchInterval: 60000,
  });
  const devices = query.data?.devices ?? [];

  return (
    <Card>
      <CardHeader
        title="Per-router network summary"
        subtitle="Routing table, NAT rules and interface state listed router by router — each table row is one router, nothing is combined across the fleet."
        actions={
          query.data ? (
            <span className="text-[11px] text-slate-500">snapshot {formatAgo(query.data.generated_at)}</span>
          ) : null
        }
      />

      {query.isLoading ? <LoadingBlock label="Loading routing, NAT and interface summaries…" /> : null}
      {query.isError ? (
        <div className="px-5 py-4">
          <ErrorMessage
            message={query.error instanceof Error ? query.error.message : "Could not load network summaries."}
          />
        </div>
      ) : null}

      {query.data && devices.length === 0 ? (
        <EmptyState icon={Network} title="No routers" description="Add a router to see its routing, NAT and interface summaries." />
      ) : null}

      {devices.length > 0 ? <NetworkSummaryTables devices={devices} /> : null}
    </Card>
  );
}
