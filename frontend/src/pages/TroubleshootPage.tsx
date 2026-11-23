import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  BrainCircuit,
  Building2,
  Clock3,
  Globe2,
  History,
  Lightbulb,
  Network,
  RotateCcw,
  Router,
  Search,
  Send,
  ShieldAlert,
  User,
} from "lucide-react";
import { api, ApiError, type Diagnosis, type DiagnosisHistoryItem } from "../lib/api";
import { formatAgo } from "../lib/format";
import { ConfidenceBar } from "../components/charts";
import { SavedTraceList } from "../components/SavedTraceList";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CodeBlock,
  EmptyState,
  ErrorMessage,
  InfoMessage,
  LinkButton,
  PageHeader,
  Select,
  Spinner,
  type Tone,
} from "../components/ui";

type ScopeType = "network" | "site" | "device";

type ChatMessage =
  | { id: string; role: "user"; text: string; at: string }
  | { id: string; role: "assistant"; diagnosis: Diagnosis; at: string };

const healthTone: Record<Diagnosis["health"], Tone> = {
  critical: "danger",
  degraded: "warning",
  healthy: "success",
};

const severityOrder: Record<string, number> = { critical: 0, warning: 1, info: 2 };

const suggestionPrompts = [
  "What is the most urgent thing to fix right now?",
  "Why are users losing connectivity at this site?",
  "Is there a loop or broadcast storm in the network?",
  "Which device is generating the most alerts and why?",
  "How do I reduce alert noise without hiding real problems?",
];

function scopeLabel(scopeType: ScopeType, sites: { id: number; name: string }[], devices: { id: number; name: string }[], siteId: string, deviceId: string) {
  if (scopeType === "site") return sites.find((site) => String(site.id) === siteId)?.name ?? "Site";
  if (scopeType === "device") return devices.find((device) => String(device.id) === deviceId)?.name ?? "Device";
  return "Entire network";
}

function healthDot(health: string) {
  return health === "critical" ? "bg-rose-400" : health === "degraded" ? "bg-amber-400" : "bg-emerald-400";
}

export default function TroubleshootPage() {
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const devicesQuery = useQuery({ queryKey: ["devices"], queryFn: () => api.devices.list() });
  const sitesQuery = useQuery({ queryKey: ["sites"], queryFn: api.sites.list });
  const historyQuery = useQuery({ queryKey: ["diagnosis-history"], queryFn: api.troubleshoot.history });
  const tracesQuery = useQuery({
    queryKey: ["traceroutes", "troubleshoot"],
    queryFn: () => api.automation.traceroutes({ limit: 50 }),
    staleTime: 15000,
  });

  const devices = devicesQuery.data ?? [];
  const sites = sitesQuery.data ?? [];

  const [scopeType, setScopeType] = useState<ScopeType>(searchParams.get("device") ? "device" : searchParams.get("site") ? "site" : "network");
  const [siteId, setSiteId] = useState<string>(searchParams.get("site") ?? "");
  const [deviceId, setDeviceId] = useState<string>(searchParams.get("device") ?? "");
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const scopedTraces = useMemo(() => {
    const runs = tracesQuery.data ?? [];
    if (scopeType === "device") {
      if (!deviceId) return [];
      return runs.filter((run) => run.device_id === Number(deviceId));
    }
    if (scopeType === "site") {
      if (!siteId) return [];
      const allowed = new Set(devices.filter((device) => String(device.site_id) === siteId).map((device) => device.id));
      return runs.filter((run) => allowed.has(run.device_id));
    }
    return runs;
  }, [tracesQuery.data, scopeType, deviceId, siteId, devices]);
  const visibleTraces = scopedTraces.slice(0, 8);

  useEffect(() => {
    if (!siteId && sites.length) setSiteId(String(sites[0].id));
  }, [sites, siteId]);

  useEffect(() => {
    if (!deviceId && devices.length) setDeviceId(String(devices[0].id));
  }, [devices, deviceId]);

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  const analyzeMutation = useMutation({
    mutationFn: (body: { question: string; scope_type: ScopeType; site_id: number | null; device_id: number | null }) =>
      api.troubleshoot.analyze(body),
    onSuccess: (diagnosis) => {
      setMessages((current) => [
        ...current,
        { id: `a-${Date.now()}`, role: "assistant", diagnosis, at: new Date().toISOString() },
      ]);
      setError(null);
      queryClient.invalidateQueries({ queryKey: ["diagnosis-history"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Analysis failed"),
  });

  const runAnalysis = (override?: string) => {
    const prompt =
      (override ?? question).trim() ||
      (scopeType === "device"
        ? `Why is ${scopeLabel(scopeType, sites, devices, siteId, deviceId)} unhealthy?`
        : scopeType === "site"
          ? `What is wrong at ${scopeLabel(scopeType, sites, devices, siteId, deviceId)}?`
          : "Give me a full health assessment of the network.");

    if (scopeType === "site" && !siteId) {
      setError("Select a site to scope this analysis.");
      return;
    }
    if (scopeType === "device" && !deviceId) {
      setError("Select a device to scope this analysis.");
      return;
    }

    setMessages((current) => [
      ...current,
      { id: `u-${Date.now()}`, role: "user", text: prompt, at: new Date().toISOString() },
    ]);
    setQuestion("");
    setError(null);
    analyzeMutation.mutate({
      question: prompt,
      scope_type: scopeType,
      site_id: scopeType === "site" ? Number(siteId) : null,
      device_id: scopeType === "device" ? Number(deviceId) : null,
    });
  };

  const loadHistoryItem = (item: DiagnosisHistoryItem) => {
    setMessages((current) => [
      ...current,
      { id: `u-h-${item.id}`, role: "user", text: item.question, at: item.created_at },
      { id: `a-h-${item.id}`, role: "assistant", diagnosis: item.result, at: item.created_at },
    ]);
  };

  const scopeChoices: { id: ScopeType; label: string; description: string; icon: typeof Globe2 }[] = [
    { id: "network", label: "Network", description: "All sites and devices", icon: Globe2 },
    { id: "site", label: "Site", description: "One branch or location", icon: Building2 },
    { id: "device", label: "Device", description: "A single router", icon: Router },
  ];

  const hasDevices = devices.length > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Diagnostics"
        title="Troubleshoot"
        description="Correlate device health, interface counters, alerts and logs into ranked causes and next actions, using only telemetry stored on this server."
        actions={
          messages.length ? (
            <Button variant="ghost" onClick={() => setMessages([])}>
              <RotateCcw className="h-4 w-4" /> New analysis
            </Button>
          ) : null
        }
      />

      {!hasDevices ? (
        <EmptyState
          icon={Router}
          title="Add a MikroTik device first"
          description="The troubleshooting engine works from live telemetry. Onboard a router and let it poll for a minute, then come back."
          action={
            <LinkButton to="/devices">Go to devices</LinkButton>
          }
        />
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="flex min-h-[68vh] flex-col">
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <BrainCircuit className="h-4 w-4 text-slate-500" /> Analysis workspace
              </span>
            }
            subtitle="Answers are generated from your stored telemetry — no external model calls."
            actions={
              <div className="flex items-center gap-2">
                <Badge tone="muted" dot>
                  local engine
                </Badge>
                <Badge tone="muted">
                  scope: {scopeLabel(scopeType, sites, devices, siteId, deviceId)}
                </Badge>
              </div>
            }
          />

          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-6">
            {messages.length === 0 ? (
              <div className="mx-auto max-w-2xl py-6 text-center">
                <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-md border border-line bg-panel2 text-slate-400">
                  <Search className="h-5 w-5" />
                </div>
                <h2 className="text-lg font-semibold text-slate-100">What should we investigate?</h2>
                <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-slate-400">
                  Ask about outages, flapping links, high CPU, interface errors or alert floods. The engine gathers
                  evidence from {devices.length} device(s){sites.length ? ` across ${sites.length} site(s)` : ""} and
                  explains its reasoning.
                </p>
                <div className="mt-6 grid gap-2 text-left sm:grid-cols-2">
                  {suggestionPrompts.slice(0, 4).map((prompt) => (
                    <button
                      key={prompt}
                      onClick={() => runAnalysis(prompt)}
                      className="group flex items-start gap-2 rounded-md border border-line bg-panel px-3.5 py-3 text-left text-xs text-slate-300 transition hover:border-accent/40 hover:bg-accent/[0.03]"
                    >
                      <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span>{prompt}</span>
                    </button>
                  ))}
                </div>
                <p className="mt-4 text-[11px] text-slate-600">
                  Scope is {scopeType === "network" ? "the entire network" : scopeType === "site" ? "the selected site" : "the selected device"} —
                  adjust it under Analysis scope.
                </p>
              </div>
            ) : null}

            {messages.map((message) =>
              message.role === "user" ? (
                <div key={message.id} className="flex justify-end gap-3">
                  <div className="max-w-[85%] rounded-md bg-primary px-4 py-2.5 text-[#ffffff]">
                    <p className="text-sm leading-relaxed">{message.text}</p>
                    <p className="mt-1 flex items-center justify-end gap-1 text-[10px] text-[#c3cad6]">
                      <User className="h-3 w-3" /> {formatAgo(message.at)}
                    </p>
                  </div>
                </div>
              ) : (
                <div key={message.id} className="flex gap-3">
                  <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-slate-400">
                    <Search className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1 rounded-md border border-line bg-panel2/50 p-4">
                    <DiagnosisView diagnosis={message.diagnosis} />
                  </div>
                </div>
              )
            )}

            {analyzeMutation.isPending ? (
              <div className="flex gap-3">
                <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-slate-400">
                  <Search className="h-4 w-4" />
                </div>
                <div className="flex-1 rounded-md border border-line bg-panel2/50 p-4">
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <Spinner className="h-4 w-4" /> Collecting telemetry, evaluating alert rules and correlating log
                    evidence…
                  </div>
                  <div className="mt-3 space-y-2">
                    <div className="h-2 w-2/3 animate-pulse rounded bg-white/[0.06]" />
                    <div className="h-2 w-1/2 animate-pulse rounded bg-white/[0.05]" />
                    <div className="h-2 w-3/5 animate-pulse rounded bg-white/[0.04]" />
                  </div>
                </div>
              </div>
            ) : null}
            <div ref={scrollRef} />
          </div>

          <div className="border-t border-line/70 px-4 py-3">
            {error ? <ErrorMessage message={error} className="mb-2" /> : null}
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <textarea
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      if (!analyzeMutation.isPending && hasDevices) runAnalysis();
                    }
                  }}
                  rows={2}
                  placeholder={`Ask about ${scopeLabel(scopeType, sites, devices, siteId, deviceId)} — e.g. "why did latency spike overnight?"`}
                  className="input min-h-[52px] resize-none"
                />
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-600">
                  <Badge tone="muted">{scopeType}</Badge>
                  <span>Enter to send · Shift+Enter for a new line</span>
                </div>
              </div>
              <Button
                onClick={() => runAnalysis()}
                loading={analyzeMutation.isPending}
                disabled={!hasDevices}
                variant="primary"
                className="h-[52px]"
              >
                <Send className="h-4 w-4" /> Analyze
              </Button>
            </div>
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Analysis scope" subtitle="Applied to the next question" />
            <div className="space-y-2 px-4 py-4">
              {scopeChoices.map((choice) => {
                const Icon = choice.icon;
                const active = scopeType === choice.id;
                return (
                  <button
                    key={choice.id}
                    onClick={() => setScopeType(choice.id)}
                    className={`flex w-full items-center gap-3 rounded-md border px-3 py-2.5 text-left transition ${
                      active
                        ? "border-accent/40 bg-accent/[0.04]"
                        : "border-line bg-panel hover:border-slate-600/50"
                    }`}
                  >
                    <span
                      className={`flex h-8 w-8 items-center justify-center rounded-md border ${
                        active ? "border-accent/30 text-accent" : "border-line text-slate-500"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-slate-200">{choice.label}</span>
                      <span className="block text-[11px] text-slate-500">{choice.description}</span>
                    </span>
                    <span
                      className={`h-2 w-2 rounded-full ${active ? "bg-accent" : "bg-slate-700"}`}
                    />
                  </button>
                );
              })}

              {scopeType === "site" ? (
                <div className="pt-1">
                  <p className="label">Site</p>
                  <Select value={siteId} onChange={(event) => setSiteId(event.target.value)}>
                    {sites.map((site) => (
                      <option key={site.id} value={site.id}>
                        {site.name} · {site.device_count} device(s)
                      </option>
                    ))}
                  </Select>
                </div>
              ) : null}

              {scopeType === "device" ? (
                <div className="pt-1">
                  <p className="label">Device</p>
                  <Select value={deviceId} onChange={(event) => setDeviceId(event.target.value)}>
                    {devices.map((device) => (
                      <option key={device.id} value={device.id}>
                        {device.name} · {device.status}
                      </option>
                    ))}
                  </Select>
                </div>
              ) : null}
            </div>
          </Card>

          <Card>
            <CardHeader title="Recent analyses" subtitle="Saved diagnoses" />
            <div className="divide-y divide-line/40">
              {(historyQuery.data ?? []).slice(0, 6).map((item) => (
                <button
                  key={item.id}
                  onClick={() => loadHistoryItem(item)}
                  className="flex w-full items-start gap-2.5 px-4 py-2.5 text-left transition hover:bg-panel2/70"
                >
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${healthDot(item.result.health)}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-slate-300">{item.question}</span>
                    <span className="mt-0.5 flex items-center gap-2 text-[10px] text-slate-600">
                      <Clock3 className="h-3 w-3" /> {formatAgo(item.created_at)} · {item.scope_type}
                    </span>
                  </span>
                </button>
              ))}
              {(historyQuery.data ?? []).length === 0 ? (
                <p className="px-4 py-6 text-center text-[11px] text-slate-500">No analyses yet.</p>
              ) : null}
            </div>
          </Card>

          <Card className="p-4">
            <p className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <ShieldAlert className="h-4 w-4 text-amber-300" /> Deterministic by design
            </p>
            <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
              Findings come from threshold rules, interface state, log classification and alert correlation. No data
              leaves your deployment. An LLM provider can be enabled later in Settings.
            </p>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <History className="h-4 w-4 text-slate-500" /> Saved traceroutes
            </span>
          }
          subtitle="Past traces keep the AS number and organization captured at run time, so you can review them without re-running."
          actions={
            <Badge tone="muted">
              scope: {scopeLabel(scopeType, sites, devices, siteId, deviceId)}
            </Badge>
          }
        />
        <div className="px-5 py-4">
          {tracesQuery.isLoading ? (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Spinner className="h-4 w-4" /> Loading saved traces…
            </div>
          ) : visibleTraces.length ? (
            <div className="space-y-2">
              <SavedTraceList runs={visibleTraces} showDevice />
              {scopedTraces.length > visibleTraces.length ? (
                <p className="text-[11px] text-slate-600">
                  Showing the latest {visibleTraces.length} of {scopedTraces.length} traces in this scope.
                </p>
              ) : null}
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-md border border-dashed border-line px-4 py-5 text-xs text-slate-500">
              <Network className="mt-0.5 h-4 w-4" />
              <span>
                No saved traceroutes for this scope yet. Run a traceroute from a device's Troubleshoot diagnostics and
                it will appear here with its AS labels.
              </span>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

function DiagnosisView({ diagnosis }: { diagnosis: Diagnosis }) {
  const findings = useMemo(
    () => [...diagnosis.findings].sort((a, b) => (severityOrder[a.severity] ?? 3) - (severityOrder[b.severity] ?? 3)),
    [diagnosis.findings]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={healthTone[diagnosis.health]} dot>
            {diagnosis.health}
          </Badge>
          <span className="text-[11px] text-slate-500">
            {diagnosis.scope.type === "network"
              ? "Whole network"
              : diagnosis.scope.site_name ?? diagnosis.scope.device_name ?? diagnosis.scope.type}
          </span>
          <span className="text-[11px] text-slate-600">· {formatAgo(diagnosis.generated_at)}</span>
        </div>
        <span className="font-mono text-[10px] text-slate-600">{diagnosis.engine}</span>
      </div>

      <p className="text-sm leading-relaxed text-slate-200">{diagnosis.summary}</p>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {[
          ["Devices", diagnosis.stats.devices],
          ["Online", diagnosis.stats.online],
          ["Offline", diagnosis.stats.offline],
          ["Open alerts", diagnosis.stats.open_alerts],
          ["Critical", diagnosis.stats.critical_alerts],
          ["Incidents", diagnosis.stats.open_incidents],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-md border border-line bg-panel2/60 px-2.5 py-2">
            <p className="text-[10px] uppercase tracking-[0.08em] text-slate-600">{label}</p>
            <p className="mt-0.5 font-mono text-sm text-slate-200">{value}</p>
          </div>
        ))}
      </div>

      {findings.length ? (
        <div>
          <p className="label flex items-center gap-1.5">
            <Network className="h-3.5 w-3.5" /> Findings ({findings.length})
          </p>
          <div className="space-y-2">
            {findings.map((finding, index) => (
              <div
                key={`${finding.title}-${index}`}
                className={`rounded-md border border-line border-l-2 bg-panel px-3.5 py-3 ${
                  finding.severity === "critical"
                    ? "border-l-rose-400/80"
                    : finding.severity === "warning"
                      ? "border-l-amber-400/80"
                      : "border-l-slate-400/60"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={finding.severity === "critical" ? "danger" : finding.severity === "warning" ? "warning" : "info"}>
                    {finding.severity}
                  </Badge>
                  <p className="text-xs font-semibold text-slate-100">{finding.title}</p>
                  {finding.device_id ? (
                    <Link
                      to={`/devices/${finding.device_id}`}
                      className="text-[11px] text-accent underline-offset-4 hover:underline"
                    >
                      {finding.device_name ?? "device"}
                    </Link>
                  ) : null}
                  {finding.site_name ? <span className="text-[10px] text-slate-600">{finding.site_name}</span> : null}
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{finding.detail}</p>
                {finding.evidence.length ? (
                  <ul className="mt-2 space-y-1">
                    {finding.evidence.slice(0, 4).map((item, evidenceIndex) => (
                      <li key={evidenceIndex} className="flex gap-1.5 font-mono text-[11px] text-slate-500">
                        <span className="text-slate-500">·</span> {item}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {finding.recommendation ? (
                  <p className="mt-2 rounded border border-line bg-panel2 px-2.5 py-1.5 text-[11px] text-slate-500">
                    <Lightbulb className="mr-1 inline h-3 w-3 text-amber-400" />
                    {finding.recommendation}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <p className="rounded-md border border-emerald-500/20 bg-emerald-500/[0.05] px-3.5 py-3 text-xs text-emerald-200/80">
          No rule violations detected in this scope.
        </p>
      )}

      {diagnosis.root_causes.length ? (
        <div>
          <p className="label flex items-center gap-1.5">
            <BrainCircuit className="h-3.5 w-3.5" /> Ranked root causes
          </p>
          <div className="space-y-2">
            {diagnosis.root_causes.map((cause, index) => (
              <div key={`${cause.cause}-${index}`} className="rounded-md border border-line/70 bg-panel2/30 px-3.5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-100">
                    <span className="mr-2 font-mono text-[11px] text-slate-600">#{index + 1}</span>
                    {cause.cause}
                  </p>
                  <ConfidenceBar value={cause.confidence} />
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{cause.reasoning}</p>
                {cause.related_devices.length ? (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {cause.related_devices.map((name) => (
                      <span key={name} className="rounded border border-line bg-panel2 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                        {name}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {diagnosis.recommendations.length ? (
        <div>
          <p className="label">Recommended next steps</p>
          <div className="space-y-2">
            {diagnosis.recommendations.map((recommendation, index) => (
              <div key={`${recommendation.title}-${index}`} className="rounded-md border border-line/70 px-3.5 py-3">
                <p className="text-xs font-semibold text-slate-200">
                  <span className="mr-2 font-mono text-[11px] text-slate-500">{String(index + 1).padStart(2, "0")}</span>
                  {recommendation.title}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">{recommendation.detail}</p>
                {recommendation.command ? <CodeBlock lines={[recommendation.command]} className="mt-2" /> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <InfoMessage
        message={
          <span className="text-[11px] leading-relaxed">
            <strong className="font-semibold">Engine note.</strong> {diagnosis.llm.note}
          </span>
        }
      />
    </div>
  );
}
