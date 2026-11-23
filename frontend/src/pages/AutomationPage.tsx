import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronRight,
  CircleSlash,
  FileCode2,
  Gauge,
  Plus,
  Radar,
  RefreshCw,
  Router,
  ShieldCheck,
  Siren,
  Terminal,
  Workflow,
} from "lucide-react";
import { api, ApiError, type ActionType, type AutomationTemplate, type Proposal, type SubnetPlan } from "../lib/api";
import AutomationTemplatesPanel from "../components/AutomationTemplatesPanel";
import ChangeFormModal from "../components/ChangeFormModal";
import { DiagnosticsPanel } from "../components/DiagnosticsPanel";
import { ProposalTable } from "../components/ProposalTable";
import ScriptComposerModal from "../components/ScriptComposerModal";
import SubnetPlansPanel from "../components/SubnetPlansPanel";
import TemplateEditorModal from "../components/TemplateEditorModal";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorMessage,
  InfoMessage,
  LinkButton,
  LoadingBlock,
  PageHeader,
  StatCard,
  Tabs,
} from "../components/ui";

type StatusFilter = "all" | Proposal["status"];

const statusTabs = [
  { id: "all", label: "All" },
  { id: "pending", label: "Pending" },
  { id: "approved", label: "Approved" },
  { id: "applied", label: "Applied" },
  { id: "rejected", label: "Rejected" },
  { id: "failed", label: "Failed" },
];

function riskTone(risk: ActionType["risk"]) {
  return risk === "medium" ? "warning" : "success";
}

export default function AutomationPage() {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [changeOpen, setChangeOpen] = useState(false);
  const [initialAction, setInitialAction] = useState<string | undefined>(undefined);
  const [scriptOpen, setScriptOpen] = useState(false);
  const [initialTemplateId, setInitialTemplateId] = useState<number | null>(null);
  const [templateEditorOpen, setTemplateEditorOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<AutomationTemplate | null>(null);

  const proposalsQuery = useQuery({
    queryKey: ["proposals", { all: true }],
    queryFn: () => api.automation.proposals({ limit: 200 }),
    refetchInterval: 20000,
  });
  const actionsQuery = useQuery({
    queryKey: ["action-types"],
    queryFn: api.automation.actions,
    staleTime: Infinity,
  });
  const devicesQuery = useQuery({ queryKey: ["devices"], queryFn: () => api.devices.list() });
  const templatesQuery = useQuery({ queryKey: ["templates"], queryFn: api.automation.templates });
  const subnetPlansQuery = useQuery({ queryKey: ["subnet-plans"], queryFn: api.automation.subnetPlans });

  const proposals = proposalsQuery.data ?? [];
  const actions = actionsQuery.data ?? [];
  const devices = devicesQuery.data ?? [];
  const templates = templatesQuery.data ?? [];
  const subnetPlans = subnetPlansQuery.data ?? [];

  const counts = useMemo(
    () => ({
      pending: proposals.filter((proposal) => proposal.status === "pending").length,
      approved: proposals.filter((proposal) => proposal.status === "approved").length,
      applied: proposals.filter((proposal) => proposal.status === "applied").length,
      failed: proposals.filter((proposal) => proposal.status === "failed").length,
    }),
    [proposals]
  );

  const visible = useMemo(
    () => (filter === "all" ? proposals : proposals.filter((proposal) => proposal.status === filter)),
    [proposals, filter]
  );

  const openProposal = (action?: string) => {
    setInitialAction(action);
    setChangeOpen(true);
  };

  const deleteTemplate = useMutation({
    mutationFn: (template: AutomationTemplate) => api.automation.removeTemplate(template.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["templates"] }),
    onError: (err) =>
      window.alert(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Could not delete template"),
  });

  const openComposer = (template?: AutomationTemplate) => {
    setInitialTemplateId(template ? template.id : null);
    setScriptOpen(true);
  };

  const openTemplateEditor = (template: AutomationTemplate | null) => {
    setEditingTemplate(template);
    setTemplateEditorOpen(true);
  };

  const refreshTemplates = () => queryClient.invalidateQueries({ queryKey: ["templates"] });

  const handleDeleteTemplate = (template: AutomationTemplate) => {
    if (window.confirm(`Delete the template "${template.name}"? Existing proposals are not affected.`)) {
      deleteTemplate.mutate(template);
    }
  };

  const deleteSubnetPlan = useMutation({
    mutationFn: (plan: SubnetPlan) => api.automation.removeSubnetPlan(plan.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["subnet-plans"] }),
    onError: (err) =>
      window.alert(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Could not delete the IP plan"),
  });

  const handleDeleteSubnetPlan = (plan: SubnetPlan) => {
    if (window.confirm(`Delete the IP plan "${plan.name}"? The router is not changed.`)) {
      deleteSubnetPlan.mutate(plan);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Automation"
        title="Change control"
        description="NetPilot proposes precise RouterOS changes; an engineer reviews and approves every one. Nothing touches a router without explicit approval and an explicit apply."
        actions={
          <>
            <Button variant="ghost" onClick={() => proposalsQuery.refetch()} loading={proposalsQuery.isFetching}>
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
            <Button variant="secondary" onClick={() => openComposer()} disabled={!devices.length}>
              <FileCode2 className="h-4 w-4" /> Write script
            </Button>
            <Button onClick={() => openProposal()} disabled={!devices.length}>
              <Plus className="h-4 w-4" /> New proposal
            </Button>
          </>
        }
      />

      {!devices.length ? (
        <EmptyState
          icon={Router}
          title="No devices to change yet"
          description="Onboard a MikroTik router first. Change proposals always target a specific device."
          action={
            <LinkButton to="/devices">Go to devices</LinkButton>
          }
        />
      ) : (
        <>
          <InfoMessage
            message={
              <span>
                <span className="flex flex-wrap items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Approval gate: <strong className="font-semibold">request</strong>
                  <ChevronRight className="h-3 w-3" />
                  <strong className="font-semibold">approve</strong>
                  <ChevronRight className="h-3 w-3" />
                  <strong className="font-semibold">apply</strong>
                </span>
                <span className="mt-1 block text-xs">
                  Commands are rendered from validated parameters and shown before anything runs.
                </span>
              </span>
            }
          />

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Awaiting approval" value={counts.pending} icon={Workflow} tone={counts.pending ? "warning" : "default"} hint="Needs a reviewer" />
            <StatCard label="Approved queue" value={counts.approved} icon={CheckCircle2} tone="info" hint="Ready to apply" />
            <StatCard label="Applied" value={counts.applied} icon={Gauge} tone="success" hint="Executed on the router" />
            <StatCard label="Failed" value={counts.failed} icon={CircleSlash} tone={counts.failed ? "danger" : "default"} hint="Check the result detail" />
          </div>

          <AutomationTemplatesPanel
            templates={templates}
            loading={templatesQuery.isLoading}
            error={templatesQuery.isError}
            onCreate={() => openTemplateEditor(null)}
            onEdit={openTemplateEditor}
            onUse={openComposer}
            onDelete={handleDeleteTemplate}
          />

          <SubnetPlansPanel
            plans={subnetPlans}
            loading={subnetPlansQuery.isLoading}
            error={subnetPlansQuery.isError}
            onDelete={handleDeleteSubnetPlan}
          />

          <Card>
            <CardHeader
              title="Change proposals"
              subtitle="Every proposal retains its exact commands, parameters and result"
              actions={
                <Tabs tabs={statusTabs} active={filter} onChange={(id) => setFilter(id as StatusFilter)} />
              }
            />
            {proposalsQuery.isLoading ? <LoadingBlock label="Loading proposals…" /> : null}
            {proposalsQuery.isError ? (
              <div className="p-5">
                <ErrorMessage message="Could not load change proposals." />
              </div>
            ) : null}
            {!proposalsQuery.isLoading && !proposalsQuery.isError ? (
              <ProposalTable proposals={visible} onCreate={() => openProposal()} />
            ) : null}
          </Card>

          <Card>
            <CardHeader
              title={
                <span className="flex items-center gap-2">
                  <Workflow className="h-4 w-4 text-slate-400" /> Action catalog
                </span>
              }
              subtitle="Safe, validated RouterOS operations available for automation"
            />
            {actionsQuery.isLoading ? <LoadingBlock label="Loading catalog…" /> : null}
            <div className="grid gap-3 px-5 py-5 md:grid-cols-2 xl:grid-cols-3">
              {actions.map((action) => (
                <div
                  key={action.type}
                  className="flex flex-col rounded-md border border-line bg-panel2/40 p-4 transition hover:border-accent/30"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-100">{action.label}</p>
                    <Badge tone={riskTone(action.risk)}>{action.risk} risk</Badge>
                  </div>
                  <p className="mt-1.5 flex-1 text-xs leading-relaxed text-slate-400">{action.description}</p>
                  <div className="mt-3 flex flex-wrap gap-1">
                    {action.params.map((param) => (
                      <span
                        key={param.name}
                        className="rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-[10px] text-slate-500"
                      >
                        {param.name}
                      </span>
                    ))}
                  </div>
                  <Button size="sm" variant="secondary" className="mt-3" onClick={() => openProposal(action.type)}>
                    <ShieldCheck className="h-3.5 w-3.5" /> Propose
                  </Button>
                </div>
              ))}
              {!actionsQuery.isLoading && actions.length === 0 ? (
                <p className="col-span-full py-6 text-center text-xs text-slate-500">No actions available.</p>
              ) : null}
            </div>
          </Card>

          <Card>
            <CardHeader
              title={
                <span className="flex items-center gap-2">
                  <Radar className="h-4 w-4 text-slate-400" /> Reachability diagnostics
                </span>
              }
              subtitle="Run ping or traceroute from the router itself — read-only operational tooling"
            />
            <div className="px-5 py-5">
              <DiagnosticsPanel devices={devices} />
            </div>
          </Card>

          <Card className="p-4">
            <div className="flex items-start gap-2 text-[11px] leading-relaxed text-slate-500">
              <Siren className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300/80" />
              <span>
                Operational guidance: prefer proposing changes during maintenance windows, and verify routing adjacencies
                and management reachability after applying. Failed applies record the router's error verbatim in the
                proposal detail. Destructive actions (firmware, resets) are intentionally not in the catalog.
              </span>
            </div>
          </Card>
        </>
      )}

      <ChangeFormModal
        open={changeOpen}
        onClose={() => setChangeOpen(false)}
        devices={devices}
        initialAction={initialAction}
        onCreated={() => {
          proposalsQuery.refetch();
        }}
      />

      <ScriptComposerModal
        open={scriptOpen}
        onClose={() => setScriptOpen(false)}
        devices={devices}
        templates={templates}
        initialTemplateId={initialTemplateId}
        onCreated={() => {
          proposalsQuery.refetch();
        }}
        onPlanSaved={() => queryClient.invalidateQueries({ queryKey: ["subnet-plans"] })}
      />

      <TemplateEditorModal
        open={templateEditorOpen}
        template={editingTemplate}
        onClose={() => setTemplateEditorOpen(false)}
        onSaved={refreshTemplates}
      />
    </div>
  );
}
