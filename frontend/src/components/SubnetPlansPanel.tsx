import { useState } from "react";
import { Calculator, Eye, Trash2 } from "lucide-react";
import type { SubnetPlan } from "../lib/api";
import { formatDateTime } from "../lib/format";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorMessage,
  InfoMessage,
  LoadingBlock,
  Modal,
} from "./ui";

const SOURCE_TONES: Record<string, "info" | "success" | "muted"> = {
  router: "info",
  dhcp: "success",
  arp: "muted",
};

const SOURCE_LABELS: Record<string, string> = {
  router: "router",
  dhcp: "DHCP",
  arp: "ARP",
};

function planTotals(plan: SubnetPlan) {
  const used = plan.usage?.used ?? plan.subnets.reduce((sum, subnet) => sum + (subnet.used_count ?? 0), 0);
  const free =
    plan.usage?.free ?? plan.subnets.reduce((sum, subnet) => sum + (subnet.free_count ?? subnet.usable), 0);
  return { used, free };
}

function usageNote(plan: SubnetPlan): string | null {
  const usage = plan.usage;
  if (!usage || usage.collected === undefined) {
    return "This plan was saved before usage snapshots. Save it again from Write script to capture used and free IPs.";
  }
  if (!usage.collected) {
    return usage.error
      ? `Usage snapshot unavailable: ${usage.error} Used counts only include router addresses.`
      : "No live usage snapshot was stored. Used counts only include router addresses.";
  }
  const missing = [usage.lease_data === false ? "DHCP leases" : "", usage.arp_data === false ? "ARP entries" : ""].filter(
    Boolean
  );
  if (missing.length) return `${missing.join(" and ")} were not returned by this router; those addresses may be missing.`;
  return null;
}

export default function SubnetPlansPanel({
  plans,
  loading,
  error,
  onDelete,
}: {
  plans: SubnetPlan[];
  loading: boolean;
  error: boolean;
  onDelete: (plan: SubnetPlan) => void;
}) {
  const [selected, setSelected] = useState<SubnetPlan | null>(null);
  const activePlan = selected ? plans.find((plan) => plan.id === selected.id) ?? selected : null;
  const note = activePlan ? usageNote(activePlan) : null;

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Calculator className="h-4 w-4 text-slate-400" /> IP address plans
          </span>
        }
        subtitle="Saved subnet calculations per router with used and free IP counts from a read-only router snapshot."
      />
      {loading ? <LoadingBlock label="Loading IP plans…" /> : null}
      {error ? (
        <div className="p-5">
          <ErrorMessage message="Could not load IP address plans." />
        </div>
      ) : null}
      {!loading && !error && !plans.length ? (
        <EmptyState
          icon={Calculator}
          title="No IP plans yet"
          description="Open Write script, select a router and use Save IP plan to store its networks, usable ranges, used/free IPs and host counts here."
        />
      ) : null}
      {!loading && !error && plans.length ? (
        <div className="grid gap-3 px-5 py-5 md:grid-cols-2 xl:grid-cols-3">
          {plans.map((plan) => {
            const totals = planTotals(plan);
            return (
              <div
                key={plan.id}
                className="flex flex-col rounded-md border border-line bg-panel2/40 p-4 transition hover:border-accent/30"
              >
                <p className="text-sm font-semibold text-slate-100">{plan.name}</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {plan.device_name ?? "Unknown device"} · {plan.subnets.length} subnet
                  {plan.subnets.length === 1 ? "" : "s"}
                </p>
                <p className="mt-1 font-mono text-[11px]">
                  <span className="text-amber-300">{totals.used}</span>
                  <span className="text-slate-600"> used · </span>
                  <span className="text-emerald-300">{totals.free}</span>
                  <span className="text-slate-600"> free</span>
                </p>
                <div className="mt-3 flex flex-1 flex-wrap gap-1">
                  {plan.subnets.length ? (
                    <>
                      {plan.subnets.slice(0, 3).map((subnet) => (
                        <Badge key={`${subnet.address}-${subnet.interface}`} tone="info" className="normal-case font-mono">
                          {subnet.cidr}
                        </Badge>
                      ))}
                      {plan.subnets.length > 3 ? <Badge tone="muted">+{plan.subnets.length - 3}</Badge> : null}
                    </>
                  ) : (
                    <Badge tone="muted">no IPv4 addresses</Badge>
                  )}
                </div>
                <p className="mt-3 text-[11px] text-slate-600">Updated {formatDateTime(plan.updated_at)}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <Button size="sm" onClick={() => setSelected(plan)}>
                    <Eye className="h-3.5 w-3.5" /> View plan
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => onDelete(plan)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      <Modal
        open={activePlan !== null}
        onClose={() => setSelected(null)}
        title={activePlan ? activePlan.name : "IP plan"}
        description={
          activePlan
            ? `${activePlan.device_name ?? "Unknown device"} · saved ${formatDateTime(activePlan.updated_at)}`
            : undefined
        }
        wide
        footer={
          <Button variant="ghost" onClick={() => setSelected(null)}>
            Close
          </Button>
        }
      >
        {activePlan ? (
          <div className="space-y-4">
            <InfoMessage
              message={
                <span>
                  Used IPs combine the router's addresses, bound DHCP leases and complete ARP entries from when the plan
                  was saved. Free ranges exclude the network, broadcast and used addresses. Save the plan again from{" "}
                  <strong className="font-semibold">Write script</strong> to refresh the snapshot.
                </span>
              }
            />
            {note ? <ErrorMessage message={note} /> : null}
            {activePlan.subnets.length ? (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full table-fixed text-left text-xs">
                    <colgroup>
                      <col className="w-[14%]" />
                      <col className="w-[24%]" />
                      <col className="w-[24%]" />
                      <col className="w-[20%]" />
                      <col className="w-[18%]" />
                    </colgroup>
                    <thead className="border-b border-line text-[10.5px] uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="py-2 pr-3 font-semibold">Interface</th>
                        <th className="py-2 pr-3 font-semibold">Address / network</th>
                        <th className="py-2 pr-3 font-semibold">Usable range</th>
                        <th className="py-2 pr-3 font-semibold">Broadcast</th>
                        <th className="py-2 text-right font-semibold">Used / free</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/60">
                      {activePlan.subnets.map((subnet) => {
                        const used = subnet.used_count ?? subnet.used?.length ?? 0;
                        const free = subnet.free_count ?? Math.max(subnet.usable - used, 0);
                        return (
                          <tr key={`${subnet.address}-${subnet.interface}`} className="text-slate-300">
                            <td className="break-words py-2 pr-3">{subnet.interface || "—"}</td>
                            <td className="py-2 pr-3 font-mono text-[11px]">
                              <span className="block break-all">{subnet.address}</span>
                              <span className="block break-all text-[10px] text-slate-500">{subnet.cidr}</span>
                            </td>
                            <td className="break-words py-2 pr-3 font-mono text-[11px]">
                              {subnet.first}–{subnet.last}
                            </td>
                            <td className="whitespace-nowrap py-2 pr-3 font-mono text-[11px]">{subnet.broadcast}</td>
                            <td className="whitespace-nowrap py-2 text-right font-mono text-[11px]">
                              <span className="text-amber-300">{used}</span>
                              <span className="text-slate-600"> / </span>
                              <span className="text-emerald-300">{free}</span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div>
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Address inventory
                  </p>
                  <div className="space-y-2">
                    {activePlan.subnets.map((subnet) => {
                      const used = subnet.used ?? [];
                      const ranges = subnet.free_ranges ?? [];
                      const usedCount = subnet.used_count ?? used.length;
                      const freeCount = subnet.free_count ?? 0;
                      if (!used.length && !ranges.length) return null;
                      return (
                        <details
                          key={`${subnet.address}-${subnet.interface}`}
                          className="rounded-md border border-line/70 bg-panel2/30"
                        >
                          <summary className="cursor-pointer list-none px-3 py-2 text-xs text-slate-300 [&::-webkit-details-marker]:hidden">
                            <span className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono text-[11px]">
                                {subnet.cidr} <span className="font-sans text-slate-500">on {subnet.interface}</span>
                              </span>
                              <span className="font-mono text-[11px]">
                                <span className="text-amber-300">{usedCount} used</span>
                                <span className="text-slate-600"> · </span>
                                <span className="text-emerald-300">{freeCount} free</span>
                              </span>
                            </span>
                          </summary>
                          <div className="space-y-3 border-t border-line/60 px-3 py-3">
                            <div>
                              <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                                Used addresses
                              </p>
                              {used.length ? (
                                <div className="space-y-1">
                                  {used.map((entry) => (
                                    <div
                                      key={entry.ip}
                                      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded border border-line/50 bg-panel px-2 py-1.5 text-[11px]"
                                    >
                                      <span className="font-mono text-slate-200">{entry.ip}</span>
                                      <span className="flex flex-wrap items-center gap-1">
                                        {entry.sources.map((source) => (
                                          <Badge key={source} tone={SOURCE_TONES[source] ?? "muted"} className="normal-case">
                                            {SOURCE_LABELS[source] ?? source}
                                          </Badge>
                                        ))}
                                      </span>
                                      <span className="min-w-0 flex-1 text-right text-slate-400">
                                        {entry.hostname || entry.mac || "—"}
                                        {entry.interface ? (
                                          <span className="text-slate-600"> · {entry.interface}</span>
                                        ) : null}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <p className="text-[11px] text-slate-500">No used addresses detected.</p>
                              )}
                            </div>
                            <div>
                              <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                                Free ranges
                              </p>
                              {ranges.length ? (
                                <>
                                  <div className="flex flex-wrap gap-1">
                                    {ranges.map((range) => (
                                      <span
                                        key={`${range.first}-${range.last}`}
                                        className="inline-flex items-center gap-1.5 rounded border border-emerald-500/20 bg-emerald-500/[0.06] px-2 py-0.5 font-mono text-[10.5px] text-emerald-300"
                                      >
                                        {range.first === range.last ? range.first : `${range.first} – ${range.last}`}
                                        <span className="font-sans text-emerald-500/70">{range.count}</span>
                                      </span>
                                    ))}
                                  </div>
                                  {subnet.free_ranges_truncated ? (
                                    <p className="mt-1.5 text-[10.5px] text-slate-500">
                                      Showing the first {ranges.length} of {subnet.free_range_total ?? ranges.length} free
                                      ranges.
                                    </p>
                                  ) : null}
                                </>
                              ) : (
                                <p className="text-[11px] text-slate-500">No free addresses in this subnet.</p>
                              )}
                            </div>
                          </div>
                        </details>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-500">No static IPv4 addresses were collected for this router.</p>
            )}
          </div>
        ) : null}
      </Modal>
    </Card>
  );
}
