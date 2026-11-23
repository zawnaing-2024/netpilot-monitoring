import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, Eye, ShieldCheck, X } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type Proposal } from "../lib/api";
import { Badge, Button, CodeBlock, EmptyState, ErrorMessage, Modal, type Tone } from "./ui";
import { formatDateTime } from "../lib/format";
import { Workflow } from "lucide-react";

const statusTone: Record<string, Tone> = {
  pending: "warning",
  approved: "info",
  applied: "success",
  rejected: "muted",
  failed: "danger",
};

const actionLabels: Record<string, string> = {
  "interface.set_disabled": "Interface admin state",
  "interface.set_comment": "Interface comment",
  "ip_address.add": "Add IP address",
  "dns.set": "Set DNS servers",
  "static_route.add": "Add static route",
  "system.identity.set": "Set system identity",
  "script.run": "RouterOS script",
};

export function ProposalTable({
  proposals,
  showDevice = true,
  onCreate,
}: {
  proposals: Proposal[];
  showDevice?: boolean;
  onCreate?: () => void;
}) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selected = proposals.find((proposal) => proposal.id === selectedId) ?? null;
  const visibleParams = selected
    ? Object.entries(selected.params).filter(([key]) => key !== "source")
    : [];

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["proposals"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const mutation = useMutation({
    mutationFn: ({ id, action }: { id: number; action: "approve" | "apply" | "reject" }) => {
      if (action === "approve") return api.automation.approve(id);
      if (action === "apply") return api.automation.apply(id);
      return api.automation.reject(id);
    },
    onSuccess: () => {
      setError(null);
      refresh();
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Action failed"),
  });

  if (!proposals.length) {
    return (
      <EmptyState
        icon={Workflow}
        title="No change proposals yet"
        description="Propose a RouterOS change and it will appear here for review. Nothing runs without approval."
        action={
          onCreate ? (
            <Button onClick={onCreate}>
              <ShieldCheck className="h-4 w-4" /> Propose a change
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div>
      {error ? <ErrorMessage message={error} className="mx-5 mt-4" /> : null}
      <div className="overflow-x-auto">
        <table className="table-base">
          <thead>
            <tr>
              <th>#</th>
              <th>Change</th>
              {showDevice ? <th>Device</th> : null}
              <th>Status</th>
              <th>Requested</th>
              <th>Created</th>
              <th className="text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {proposals.map((proposal) => (
              <tr key={proposal.id}>
                <td className="font-mono text-xs text-slate-500">CHG-{proposal.id}</td>
                <td>
                  <p className="font-medium text-slate-200">
                    {actionLabels[proposal.action_type] ?? proposal.action_type}
                  </p>
                  <p className="mt-0.5 max-w-[320px] truncate font-mono text-[11px] text-slate-500">
                    {proposal.commands[0] ?? "—"}
                  </p>
                </td>
                {showDevice ? (
                  <td>
                    <Link
                      to={`/devices/${proposal.device_id}`}
                      className="text-sm text-slate-300 underline-offset-4 hover:text-accent hover:underline"
                    >
                      {proposal.device_name ?? `Device ${proposal.device_id}`}
                    </Link>
                  </td>
                ) : null}
                <td>
                  <Badge tone={statusTone[proposal.status] ?? "muted"}>{proposal.status}</Badge>
                </td>
                <td className="text-xs text-slate-400">
                  {proposal.requested_by || "—"}
                  {proposal.approved_by ? <span className="block text-[11px] text-slate-600">by {proposal.approved_by}</span> : null}
                </td>
                <td className="text-xs text-slate-400">{formatDateTime(proposal.created_at)}</td>
                <td>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    <Button size="sm" variant="ghost" onClick={() => setSelectedId(proposal.id)}>
                      <Eye className="h-3.5 w-3.5" /> View
                    </Button>
                    {proposal.status === "pending" ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={mutation.isPending && mutation.variables?.id === proposal.id}
                        onClick={() => mutation.mutate({ id: proposal.id, action: "approve" })}
                      >
                        <Check className="h-3.5 w-3.5" /> Approve
                      </Button>
                    ) : null}
                    {proposal.status === "approved" ? (
                      <Button
                        size="sm"
                        loading={mutation.isPending && mutation.variables?.id === proposal.id}
                        onClick={() => mutation.mutate({ id: proposal.id, action: "apply" })}
                      >
                        Apply now
                      </Button>
                    ) : null}
                    {proposal.status === "pending" || proposal.status === "approved" ? (
                      <Button
                        size="sm"
                        variant="danger"
                        loading={mutation.isPending && mutation.variables?.id === proposal.id}
                        onClick={() => mutation.mutate({ id: proposal.id, action: "reject" })}
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal
        open={!!selected}
        onClose={() => setSelectedId(null)}
        title={selected ? `CHG-${selected.id} · ${actionLabels[selected.action_type] ?? selected.action_type}` : ""}
        description={selected ? `${selected.device_name ?? "device"} · requested by ${selected.requested_by || "unknown"}` : undefined}
        wide
      >
        {selected ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={statusTone[selected.status] ?? "muted"}>{selected.status}</Badge>
              <span className="text-xs text-slate-500">{formatDateTime(selected.created_at)}</span>
              {selected.approved_by ? (
                <span className="text-xs text-slate-500">approved by {selected.approved_by}</span>
              ) : null}
            </div>

            <div>
              <p className="label">Target commands</p>
              <CodeBlock lines={selected.commands} />
            </div>

            {visibleParams.length ? (
              <div>
                <p className="label">Parameters</p>
                <div className="grid gap-2 rounded-md border border-line bg-panel2/40 p-3 text-xs sm:grid-cols-2">
                  {visibleParams.map(([key, value]) => (
                    <div key={key} className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">{key}</span>
                      <span className="truncate font-mono text-slate-300">{String(value)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {selected.result ? (
              <div>
                <p className="label">Result</p>
                <p className="rounded-md border border-emerald-500/20 bg-emerald-500/[0.06] px-3 py-2 text-xs text-emerald-200">
                  {selected.result}
                </p>
              </div>
            ) : null}
            {selected.error ? <ErrorMessage message={selected.error} /> : null}

            <p className="text-[11px] leading-relaxed text-slate-500">
              Applied through the device's configured RouterOS connector. After applying, the next poll refreshes the
              dashboard state.
            </p>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
