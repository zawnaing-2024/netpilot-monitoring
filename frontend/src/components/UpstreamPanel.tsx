import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Gauge, Globe2, Network, RefreshCw, Settings2, Sparkles, Target } from "lucide-react";
import {
  api,
  ApiError,
  isAdmin,
  type InterfaceInfo,
  type UpstreamConfigInput,
  type UpstreamLink,
  type UpstreamLinkInput,
  type UpstreamPayload,
  type UpstreamSeriesPoint,
  type UpstreamSlaTarget,
  type UpstreamSlaWindow,
  type UpstreamTarget,
} from "../lib/api";
import { formatAgo } from "../lib/format";
import { UpstreamDailySection } from "./UpstreamDailySection";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorMessage,
  Field,
  InfoMessage,
  Input,
  Modal,
  ProgressBar,
  Select,
  Toggle,
} from "./ui";

const STATE_LABEL: Record<string, string> = {
  ok: "Healthy",
  warning: "Degraded",
  critical: "Critical",
  error: "Probe error",
  unknown: "Waiting for probe",
  disabled: "Monitoring off",
  unconfigured: "Not configured",
};

function stateTone(state: string): "success" | "warning" | "danger" | "muted" | "info" {
  if (state === "ok") return "success";
  if (state === "warning") return "warning";
  if (state === "critical" || state === "error") return "danger";
  if (state === "disabled" || state === "unconfigured") return "muted";
  return "info";
}

function targetTone(status: string): "success" | "warning" | "danger" | "muted" {
  if (status === "ok") return "success";
  if (status === "warning") return "warning";
  if (status === "critical" || status === "error") return "danger";
  return "muted";
}

function statusLabel(status: string) {
  return status === "ok" ? "reachable" : status === "error" ? "probe error" : status;
}

function formatPct(value: number | null | undefined) {
  return value == null ? "—" : `${value.toFixed(1)}%`;
}

function formatMs(value: number | null | undefined) {
  return value == null ? "—" : `${value.toFixed(1)} ms`;
}

function formatAvail(value: number | null | undefined) {
  return value == null ? "—" : `${value.toFixed(2)}%`;
}

function slaTone(state: string | undefined): "success" | "danger" | "muted" {
  if (state === "meets") return "success";
  if (state === "breach") return "danger";
  return "muted";
}

function slaLabel(state: string | undefined) {
  if (state === "meets") return "meets SLA";
  if (state === "breach") return "SLA breach";
  return "no data";
}

function utilToneClass(link: UpstreamLink | null | undefined) {
  if (!link || link.utilization_pct == null) return "text-slate-200";
  if (link.utilization_pct >= link.critical_pct) return "text-rose-300";
  if (link.utilization_pct >= link.warning_pct) return "text-amber-300";
  return "text-emerald-300";
}

function diagnosisMeta(diagnosis: UpstreamLink["diagnosis"]) {
  if (diagnosis.side === "upstream") {
    return {
      label: "Upstream issue",
      tone: (diagnosis.severity === "critical" ? "danger" : "warning") as "danger" | "warning",
      box: "border-amber-500/30 bg-amber-500/[0.06]",
    };
  }
  if (diagnosis.side === "ours") {
    return {
      label: "Our issue",
      tone: (diagnosis.severity === "critical" ? "danger" : "warning") as "danger" | "warning",
      box: "border-rose-500/30 bg-rose-500/[0.06]",
    };
  }
  if (diagnosis.side === "none") {
    return { label: "Within plan", tone: "success" as const, box: "border-line bg-panel2/30" };
  }
  return { label: "Set capacity", tone: "muted" as const, box: "border-line bg-panel2/30" };
}

function linkUtilTone(link: UpstreamLink): "success" | "warning" | "danger" | "muted" {
  if (link.utilization_pct == null) return "muted";
  if (link.utilization_pct >= link.critical_pct) return "danger";
  if (link.utilization_pct >= link.warning_pct) return "warning";
  return "success";
}

function SlaBadge({ label, sla }: { label: string; sla: UpstreamSlaWindow | undefined }) {
  const overall = sla?.overall;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-line/60 bg-panel2/30 px-3 py-2">
      <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">{label}</span>
      <Badge tone={slaTone(overall?.state)}>{slaLabel(overall?.state)}</Badge>
      <span className="font-mono text-xs text-slate-300">{formatAvail(overall?.availability_pct)} available</span>
      <span className="text-[10px] text-slate-500">
        target {overall ? formatAvail(overall.availability_target_pct) : "—"} · loss ≤{" "}
        {overall ? formatPct(overall.loss_limit_pct) : "—"} · RTT ≤{" "}
        {overall ? formatMs(overall.latency_limit_ms) : "—"}
      </span>
    </div>
  );
}

function Sparkline({
  points,
  field,
  color,
  maxFloor,
}: {
  points: UpstreamSeriesPoint[];
  field: "loss_pct" | "avg_rtt_ms";
  color: string;
  maxFloor: number;
}) {
  const values = points
    .map((point) => point[field])
    .filter((value): value is number => value != null)
    .slice(-120);
  if (values.length < 2) {
    return <div className="flex h-8 items-center text-[10px] text-slate-600">collecting…</div>;
  }
  const width = 180;
  const height = 30;
  const max = Math.max(...values, maxFloor);
  const min = 0;
  const coordinates = values.map((value, index) => {
    const x = (index / (values.length - 1)) * width;
    const y = height - ((value - min) / (max - min || 1)) * (height - 3) - 1.5;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-8 w-full" role="img" aria-label={`${field} trend`}>
      <line x1="0" y1={height - 1} x2={width} y2={height - 1} stroke="#1e293b" strokeWidth="1" />
      <polyline
        points={coordinates.join(" ")}
        fill="none"
        stroke={color}
        strokeWidth="1.6"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function TargetCard({
  target,
  history,
  color,
  sla,
}: {
  target: UpstreamTarget;
  history: UpstreamSeriesPoint[];
  color: string;
  sla?: UpstreamSlaTarget;
}) {
  const latest = target.latest;
  return (
    <div className="rounded-md border border-line/70 bg-panel2/30 px-3.5 py-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
            {target.label}
          </p>
          <p className="mt-1 truncate font-mono text-sm text-slate-200">{target.target}</p>
        </div>
        <Badge tone={targetTone(latest?.status ?? "unknown")}>{statusLabel(latest?.status ?? "unknown")}</Badge>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
        <div>
          <p className="text-[10px] text-slate-500">Loss</p>
          <p className="font-mono text-slate-200">{formatPct(latest?.loss_pct)}</p>
        </div>
        <div>
          <p className="text-[10px] text-slate-500">Avg RTT</p>
          <p className="font-mono text-slate-200">{formatMs(latest?.avg_rtt_ms)}</p>
        </div>
        <div>
          <p className="text-[10px] text-slate-500">Replies</p>
          <p className="font-mono text-slate-300">
            {latest ? `${latest.received}/${latest.sent}` : "—"}
          </p>
        </div>
      </div>
      {sla ? (
        <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
          <Badge tone={slaTone(sla.state)}>{slaLabel(sla.state)}</Badge>
          <span>
            SLA 24h · {formatAvail(sla.availability_pct)} available · {formatPct(sla.loss_pct)} loss ·{" "}
            {formatMs(sla.avg_rtt_ms)} RTT
          </span>
        </p>
      ) : null}
      {latest?.error ? <p className="mt-2 text-[11px] text-rose-300">{latest.error}</p> : null}
      <div className="mt-2 grid gap-1 sm:grid-cols-2">
        <div>
          <p className="text-[9px] uppercase tracking-[0.08em] text-slate-600">RTT · 6h</p>
          <Sparkline points={history} field="avg_rtt_ms" color={color} maxFloor={50} />
        </div>
        <div>
          <p className="text-[9px] uppercase tracking-[0.08em] text-slate-600">Loss · 6h</p>
          <Sparkline points={history} field="loss_pct" color="#f87171" maxFloor={10} />
        </div>
      </div>
      <p className="mt-1 text-[10px] text-slate-600">
        {latest ? `checked ${formatAgo(latest.ts)}` : "no probe yet"}
      </p>
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  valueClass,
}: {
  label: string;
  value: string;
  hint?: string;
  valueClass?: string;
}) {
  return (
    <div className="rounded-md border border-line/60 bg-panel2/30 px-3 py-2.5">
      <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">{label}</p>
      <p className={`mt-1 font-mono text-sm ${valueClass ?? "text-slate-200"}`}>{value}</p>
      {hint ? <p className="mt-0.5 text-[10px] text-slate-500">{hint}</p> : null}
    </div>
  );
}

function configToInput(payload: UpstreamPayload): UpstreamConfigInput {
  const { source: _source, ...config } = payload.config;
  return config;
}

export function UpstreamPanel({
  deviceId,
  interfaces,
  className,
}: {
  deviceId: number;
  interfaces: InterfaceInfo[];
  className?: string;
}) {
  const queryClient = useQueryClient();
  const canEdit = isAdmin();
  const [configOpen, setConfigOpen] = useState(false);
  const [form, setForm] = useState<UpstreamConfigInput | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [feedbackNote, setFeedbackNote] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkDraft, setLinkDraft] = useState<
    Record<string, { purchased: string; monitored: boolean }>
  >({});

  const upstreamQuery = useQuery({
    queryKey: ["device-upstream", deviceId],
    queryFn: () => api.devices.upstream(deviceId),
    enabled: Number.isFinite(deviceId) && deviceId > 0,
    refetchInterval: 20000,
  });
  const data = upstreamQuery.data;
  const detection = data?.detection;
  const primary = detection?.primary ?? null;
  const effectiveInterface = data?.effective_interface ?? "";

  const checkMutation = useMutation({
    mutationFn: () => api.devices.checkUpstream(deviceId, true),
    onSuccess: (result) => {
      queryClient.setQueryData(["device-upstream", deviceId], result.upstream);
      queryClient.invalidateQueries({ queryKey: ["device-alerts", deviceId] });
      queryClient.invalidateQueries({ queryKey: ["alerts"] });
      queryClient.invalidateQueries({ queryKey: ["upstream-daily", deviceId] });
      queryClient.invalidateQueries({ queryKey: ["upstream-day-traffic", deviceId] });
      queryClient.invalidateQueries({ queryKey: ["upstream-day-optics", deviceId] });
    },
  });
  const saveMutation = useMutation({
    mutationFn: (body: UpstreamConfigInput) => api.devices.updateUpstream(deviceId, body),
    onSuccess: (result) => {
      queryClient.setQueryData(["device-upstream", deviceId], result);
      setConfigOpen(false);
      setSaveError(null);
    },
    onError: (error) =>
      setSaveError(error instanceof ApiError ? error.detail : error instanceof Error ? error.message : "Save failed"),
  });
  const feedbackMutation = useMutation({
    mutationFn: (body: { interface: string; is_upstream: boolean }) => api.devices.upstreamFeedback(deviceId, body),
    onSuccess: (result) => {
      queryClient.setQueryData(["device-upstream", deviceId], result.upstream);
      setFeedbackNote("Model updated from your confirmation.");
    },
  });
  const linksMutation = useMutation({
    mutationFn: (links: UpstreamLinkInput[]) => api.devices.updateUpstreamLinks(deviceId, links),
    onSuccess: (result) => {
      queryClient.setQueryData(["device-upstream", deviceId], result);
      queryClient.invalidateQueries({ queryKey: ["alerts"] });
      setLinkError(null);
    },
    onError: (error) =>
      setLinkError(error instanceof ApiError ? error.detail : error instanceof Error ? error.message : "Save failed"),
  });

  const historyByTarget = useMemo(() => {
    const map = new Map<string, UpstreamSeriesPoint[]>();
    for (const point of data?.series ?? []) {
      const bucket = map.get(point.target) ?? [];
      bucket.push(point);
      map.set(point.target, bucket);
    }
    return map;
  }, [data?.series]);

  useEffect(() => {
    setFeedbackNote(null);
    setSaveError(null);
    setLinkError(null);
    setLinkDraft({});
  }, [deviceId]);

  useEffect(() => {
    setLinkDraft((current) => {
      const next: Record<string, { purchased: string; monitored: boolean }> = {};
      for (const link of data?.links ?? []) {
        next[link.interface] =
          current[link.interface] ?? {
            purchased: link.purchased_mbps ? String(link.purchased_mbps) : "",
            monitored: link.monitored !== false,
          };
      }
      return next;
    });
  }, [data?.links]);

  const openConfig = () => {
    if (data) setForm(configToInput(data));
    setSaveError(null);
    setConfigOpen(true);
  };

  const update = <K extends keyof UpstreamConfigInput>(key: K, value: UpstreamConfigInput[K]) => {
    setForm((current) => (current ? { ...current, [key]: value } : current));
  };

  const targets = data?.targets ?? [];
  const worstLoss = Math.max(
    0,
    ...targets.map((target) => target.latest?.loss_pct ?? 0)
  );
  const worstLatency = Math.max(
    0,
    ...targets.map((target) => target.latest?.avg_rtt_ms ?? 0)
  );
  const state = data?.status.state ?? "unknown";
  const colors = ["#38bdf8", "#f59e0b", "#a78bfa", "#34d399", "#fb7185"];
  const links = data?.links ?? [];
  const linkDirty = links.some((link) => {
    const draft = linkDraft[link.interface];
    if (!draft) return false;
    const purchased = Number(draft.purchased);
    const current = Number(link.purchased_mbps ?? 0);
    return (
      (Number.isFinite(purchased) ? purchased : 0) !== current ||
      draft.monitored !== (link.monitored !== false)
    );
  });
  const saveLinks = () => {
    linksMutation.mutate(
      links.map((link) => {
        const draft = linkDraft[link.interface];
        const purchased = Number(draft?.purchased ?? 0);
        return {
          interface: link.interface,
          purchased_mbps: Number.isFinite(purchased) && purchased > 0 ? purchased : 0,
          monitored: draft?.monitored ?? true,
        };
      })
    );
  };

  return (
    <Card className={className}>
      <CardHeader
        title="Upstream health"
        subtitle={
          detection
            ? `ML upstream detection · model v${detection.model.version} · ${detection.model.feedback_count} confirmation${
                detection.model.feedback_count === 1 ? "" : "s"
              }`
            : "Detecting the upstream interface and probing it from the router"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={stateTone(state)} dot={state === "ok" || state === "warning" || state === "critical"}>
              {STATE_LABEL[state] ?? state}
            </Badge>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => checkMutation.mutate()}
              loading={checkMutation.isPending}
              disabled={!data || saveMutation.isPending}
            >
              <RefreshCw className="h-3.5 w-3.5" /> Check now
            </Button>
            {canEdit ? (
              <Button size="sm" variant="secondary" onClick={openConfig} disabled={!data}>
                <Settings2 className="h-3.5 w-3.5" /> Configure
              </Button>
            ) : null}
          </div>
        }
      />
      {upstreamQuery.error ? (
        <div className="px-5 pb-4">
          <ErrorMessage
            message={upstreamQuery.error instanceof Error ? upstreamQuery.error.message : "Could not load upstream state"}
          />
        </div>
      ) : null}
      {upstreamQuery.isLoading ? (
        <div className="px-5 py-8 text-center text-xs text-slate-500">Detecting upstream interface…</div>
      ) : null}

      {data ? (
        <div className="space-y-4 px-5 pb-5 pt-4">
          {!data.config.enabled ? (
            <InfoMessage
              message={
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span>Upstream monitoring is off. Enable it to ping the detected P2P/gateway and your DNS servers continuously.</span>
                  {canEdit ? (
                    <button className="text-[11px] font-medium text-accent hover:underline" onClick={openConfig}>
                      Configure monitoring
                    </button>
                  ) : null}
                </span>
              }
            />
          ) : null}
          {detection?.route_error ? (
            <InfoMessage message={`Route lookup failed (${detection.route_error}); detection used interface and address data only.`} />
          ) : null}

          <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
            <div className="rounded-md border border-accent/25 bg-accent/[0.06] px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-accent">
                    <Sparkles className="h-3.5 w-3.5" /> Detected upstream
                  </p>
                  {primary ? (
                    <>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <span className="font-mono text-lg text-slate-100">{primary.interface}</span>
                        <Badge tone={primary.confidence >= 0.8 ? "success" : "warning"}>
                          {Math.round(primary.confidence * 100)}% confidence
                        </Badge>
                        {primary.p2p_ip ? <Badge tone="info">P2P {primary.p2p_ip}</Badge> : null}
                      </div>
                      <p className="mt-1 text-[11px] text-slate-400">
                        {primary.type || "interface"} · {primary.addresses.join(", ") || "no address"} ·{" "}
                        {primary.running ? "link up" : "link down"}
                      </p>
                    </>
                  ) : (
                    <p className="mt-2 text-sm text-amber-200">
                      No confident upstream match. Choose the upstream interface in Configure.
                    </p>
                  )}
                </div>
                {primary && canEdit ? (
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => feedbackMutation.mutate({ interface: primary.interface, is_upstream: true })}
                      loading={feedbackMutation.isPending}
                    >
                      Confirm
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => feedbackMutation.mutate({ interface: primary.interface, is_upstream: false })}
                      disabled={feedbackMutation.isPending}
                    >
                      Not upstream
                    </Button>
                  </div>
                ) : null}
              </div>
              {primary?.reasons.length ? (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {primary.reasons.map((reason) => (
                    <span
                      key={reason}
                      className="rounded border border-line/70 bg-panel/60 px-2 py-0.5 text-[10px] text-slate-400"
                    >
                      {reason}
                    </span>
                  ))}
                </div>
              ) : null}
              <p className="mt-2 text-[10px] text-slate-500">
                Effective monitoring interface: <span className="font-mono text-slate-400">{data.effective_interface || "auto route"}</span>
                {" · "}
                {data.config.source === "manual" ? "manual override" : "auto from the model"}
              </p>
              {feedbackNote ? <p className="mt-1 text-[10px] text-emerald-300">{feedbackNote}</p> : null}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Stat label="State" value={STATE_LABEL[state] ?? state} hint={`${data.status.targets} targets`} />
              <Stat
                label="Degraded"
                value={String(data.status.degraded_targets)}
                hint={data.status.degraded_targets ? "needs attention" : "all clear"}
              />
              <Stat label="Worst loss" value={formatPct(worstLoss)} hint="latest probes" />
              <Stat label="Worst RTT" value={formatMs(worstLatency)} hint="latest probes" />
              <Stat
                label="Worst link util"
                value={data.link?.utilization_pct == null ? "—" : `${data.link.utilization_pct.toFixed(1)}%`}
                hint={
                  data.link
                    ? data.link.speed_source === "manual"
                      ? `${data.link.interface} · purchased ${data.link.purchased_mbps ?? "—"} Mbps`
                      : data.link.speed_source === "interface"
                        ? `${data.link.interface} · ${data.link.warning_pct}/${data.link.critical_pct}% alert levels`
                        : `${data.link.interface} · set capacity below`
                    : "interface speed unknown"
                }
                valueClass={utilToneClass(data.link)}
              />
              <Stat
                label="Peak 24h"
                value={data.link?.peak_24h_pct == null ? "—" : `${data.link.peak_24h_pct.toFixed(1)}%`}
                hint={
                  data.link?.purchased_mbps
                    ? `purchased ${data.link.purchased_mbps} Mbps`
                    : data.link?.physical_mbps
                      ? `${data.link.physical_mbps} Mbps port`
                      : "no capacity set"
                }
              />
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <SlaBadge label="SLA 24h" sla={data.sla?.windows["24h"]} />
            <SlaBadge label="SLA 7d" sla={data.sla?.windows["7d"]} />
          </div>

          <div className="rounded-md border border-line/60 bg-panel2/20">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line/40 px-4 py-2.5">
              <div>
                <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                  <Network className="h-3.5 w-3.5 text-accent" /> Upstream links
                  <Badge tone="muted">{links.length} WAN{links.length === 1 ? "" : "s"}</Badge>
                </p>
                <p className="mt-0.5 text-[10px] text-slate-500">
                  Each WAN is scored against its own purchased capacity. SLA probes run on the primary link.
                </p>
              </div>
              {canEdit && links.length ? (
                <Button
                  size="sm"
                  variant={linkDirty ? "primary" : "ghost"}
                  onClick={saveLinks}
                  disabled={!linkDirty || linksMutation.isPending}
                  loading={linksMutation.isPending}
                >
                  Save capacities
                </Button>
              ) : null}
            </div>
            <div className="space-y-2 px-4 py-3">
              {links.length === 0 ? (
                <p className="text-[11px] text-slate-500">No WAN links detected yet.</p>
              ) : (
                links.map((link) => {
                  const draft = linkDraft[link.interface] ?? {
                    purchased: link.purchased_mbps ? String(link.purchased_mbps) : "",
                    monitored: link.monitored !== false,
                  };
                  const meta = diagnosisMeta(link.diagnosis);
                  return (
                    <div
                      key={link.interface}
                      className="rounded-md border border-line/50 bg-panel/20 px-3 py-2"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs text-slate-200">{link.interface}</span>
                            <Badge tone={link.role === "primary" ? "info" : "muted"}>
                              {link.role === "primary" ? "primary" : "secondary"}
                            </Badge>
                            <Badge tone={linkUtilTone(link)}>
                              {link.utilization_pct == null ? "no speed" : `${link.utilization_pct.toFixed(1)}%`}
                            </Badge>
                            {link.monitored === false ? <Badge tone="muted">not monitored</Badge> : null}
                          </div>
                          <p className="mt-0.5 text-[10px] text-slate-500">
                            {link.addresses?.length ? link.addresses.join(", ") : "no address"}
                            {link.gateway ? ` · gw ${link.gateway}` : ""}
                            {link.physical_mbps ? ` · ${link.physical_mbps} Mbps port` : ""}
                            {link.peak_24h_pct != null
                              ? ` · peak 24h ${link.peak_24h_pct.toFixed(0)}%`
                              : ""}
                          </p>
                        </div>
                        {canEdit ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="flex items-center gap-1.5 text-[10px] text-slate-500">
                              Purchased Mbps
                              <Input
                                type="number"
                                min={0}
                                step={1}
                                value={draft.purchased}
                                placeholder="0"
                                onChange={(event) =>
                                  setLinkDraft((current) => ({
                                    ...current,
                                    [link.interface]: { ...draft, purchased: event.target.value },
                                  }))
                                }
                                className="w-24 px-2 py-1 text-right text-xs"
                              />
                            </label>
                            <label className="flex items-center gap-1.5 text-[10px] text-slate-500">
                              <input
                                type="checkbox"
                                checked={draft.monitored}
                                onChange={(event) =>
                                  setLinkDraft((current) => ({
                                    ...current,
                                    [link.interface]: { ...draft, monitored: event.target.checked },
                                  }))
                                }
                                className="h-3.5 w-3.5 accent-sky-500"
                              />
                              Monitor
                            </label>
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-400">
                            {link.purchased_mbps
                              ? `${link.purchased_mbps} Mbps purchased`
                              : "capacity not set"}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                        <span>{link.diagnosis.headline}</span>
                        {link.diagnosis.actions[0] ? (
                          <span className="text-slate-500">— {link.diagnosis.actions[0]}</span>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              )}
              {linkError ? <p className="text-[11px] text-rose-300">{linkError}</p> : null}
            </div>
          </div>

          {data.link && data.link.utilization_pct != null ? (
            <div>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
                <span>
                  Upstream link utilization · <span className="font-mono text-slate-400">{data.link.interface}</span>
                </span>
                <span className="font-mono">
                  now {data.link.utilization_pct.toFixed(1)}% · peak 24h{" "}
                  {data.link.peak_24h_pct == null ? "—" : `${data.link.peak_24h_pct.toFixed(1)}%`} · warn{" "}
                  {data.link.warning_pct}% / crit {data.link.critical_pct}%
                </span>
              </div>
              <ProgressBar
                value={data.link.utilization_pct}
                tone={
                  data.link.utilization_pct >= data.link.critical_pct
                    ? "danger"
                    : data.link.utilization_pct >= data.link.warning_pct
                      ? "warning"
                      : "success"
                }
              />
            </div>
          ) : null}

          {data.link?.diagnosis && data.link.diagnosis.side !== "none" ? (
            <div className={`rounded-md border px-3 py-2.5 ${diagnosisMeta(data.link.diagnosis).box}`}>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={diagnosisMeta(data.link.diagnosis).tone}>
                  {diagnosisMeta(data.link.diagnosis).label}
                </Badge>
                <span className="text-xs font-semibold text-slate-200">{data.link.diagnosis.headline}</span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">{data.link.diagnosis.detail}</p>
              {data.link.diagnosis.actions.length ? (
                <ul className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-slate-400">
                  {data.link.diagnosis.actions.map((action) => (
                    <li key={action} className="flex gap-1.5">
                      <span className="text-slate-600">•</span>
                      <span>{action}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {data.config.enabled && !targets.length ? (
            <InfoMessage message="Monitoring is enabled but no target is known yet. Add DNS servers or a P2P target in Configure." />
          ) : null}

          {targets.length ? (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {targets.map((target, index) => (
                <TargetCard
                  key={target.target}
                  target={target}
                  history={historyByTarget.get(target.target) ?? []}
                  color={colors[index % colors.length]}
                  sla={data.sla?.windows["24h"].targets.find((item) => item.target === target.target)}
                />
              ))}
            </div>
          ) : null}

          <div className="border-t border-line/50 pt-4">
            <UpstreamDailySection
              deviceId={deviceId}
              interfaces={interfaces}
              effectiveInterface={effectiveInterface}
              lossWarningPct={data.config.loss_warning_pct}
              lossCriticalPct={data.config.loss_critical_pct}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/50 pt-3 text-[11px] text-slate-500">
            <span className="flex items-center gap-1.5">
              <Activity className="h-3.5 w-3.5 text-slate-600" />
              Probes run from the router every {data.config.interval_seconds}s · ping graphs live on the NOC board
            </span>
            <span className="flex items-center gap-1.5">
              <Globe2 className="h-3.5 w-3.5 text-slate-600" />
              {data.config.dns_servers ? `DNS: ${data.config.dns_servers}` : "No DNS servers configured"}
            </span>
            <span className="flex items-center gap-1.5">
              <Target className="h-3.5 w-3.5 text-slate-600" />
              {data.status.checked_at ? `last check ${formatAgo(data.status.checked_at)}` : "no checks yet"}
            </span>
          </div>
          {checkMutation.error ? (
            <ErrorMessage
              message={checkMutation.error instanceof Error ? checkMutation.error.message : "Upstream check failed"}
            />
          ) : null}
        </div>
      ) : null}

      <Modal open={configOpen} onClose={() => setConfigOpen(false)} title="Upstream monitoring">
        {form ? (
          <div className="space-y-4">
            <Toggle
              checked={form.enabled}
              onChange={(value) => update("enabled", value)}
              label="Continuous upstream probes"
              description="Ping the P2P/gateway and DNS targets from this router at the configured interval."
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Upstream interface" hint="Auto uses the ML-detected interface.">
                <Select
                  value={form.upstream_interface}
                  onChange={(event) => update("upstream_interface", event.target.value)}
                >
                  <option value="">
                    Auto — {primary?.interface || "no detection yet"}
                  </option>
                  {interfaces.map((iface) => (
                    <option key={iface.name} value={iface.name}>
                      {iface.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="P2P / target override" hint="Optional IP to ping instead of the detected gateway.">
                <Input
                  value={form.target_override}
                  placeholder={primary?.p2p_ip || "203.0.113.1"}
                  onChange={(event) => update("target_override", event.target.value)}
                />
              </Field>
            </div>
            <Field
              label="DNS servers"
              hint="Comma or newline separated. These are pinged continuously and alerted on loss/latency."
            >
              <Input
                value={form.dns_servers}
                placeholder="8.8.8.8, 1.1.1.1"
                onChange={(event) => update("dns_servers", event.target.value)}
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Interval (s)">
                <Input
                  type="number"
                  min={15}
                  max={3600}
                  value={form.interval_seconds}
                  onChange={(event) => update("interval_seconds", Number(event.target.value))}
                />
              </Field>
              <Field label="Loss warning (%)">
                <Input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={form.loss_warning_pct}
                  onChange={(event) => update("loss_warning_pct", Number(event.target.value))}
                />
              </Field>
              <Field label="Loss critical (%)">
                <Input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={form.loss_critical_pct}
                  onChange={(event) => update("loss_critical_pct", Number(event.target.value))}
                />
              </Field>
              <Field label="RTT warning (ms)">
                <Input
                  type="number"
                  min={1}
                  max={10000}
                  step={1}
                  value={form.latency_warning_ms}
                  onChange={(event) => update("latency_warning_ms", Number(event.target.value))}
                />
              </Field>
              <Field label="RTT critical (ms)">
                <Input
                  type="number"
                  min={1}
                  max={10000}
                  step={1}
                  value={form.latency_critical_ms}
                  onChange={(event) => update("latency_critical_ms", Number(event.target.value))}
                />
              </Field>
              <Field label="SLA availability target (%)" hint="24h/7d availability is judged against this value.">
                <Input
                  type="number"
                  min={50}
                  max={100}
                  step={0.1}
                  value={form.sla_availability_pct}
                  onChange={(event) => update("sla_availability_pct", Number(event.target.value))}
                />
              </Field>
              <Field
                label="Primary link capacity (Mbps)"
                hint="Fallback for the primary link, for example 1000 or 1500. 0 uses the interface speed. Routers with several WANs: set each link in the Upstream links list instead."
              >
                <Input
                  type="number"
                  min={0}
                  max={100000}
                  step={1}
                  value={form.capacity_mbps}
                  onChange={(event) => update("capacity_mbps", Number(event.target.value))}
                />
              </Field>
            </div>
            <p className="text-[11px] text-slate-500">
              Telegram and email alerts use the notification settings already configured on the server. SLA also
              counts loss above the warning threshold and RTT above the warning threshold as breaches. Utilization is
              measured against the purchased capacity, and crossing 100% reports whether the provider path or local
              demand/interface errors are the likely cause.
            </p>
            {form.enabled ? (
              <div>
                <div className="mb-1 flex items-center justify-between text-[10px] text-slate-500">
                  <span>Loss warning threshold</span>
                  <span className="font-mono">{formatPct(form.loss_warning_pct)}</span>
                </div>
                <ProgressBar value={form.loss_warning_pct} tone="warning" />
              </div>
            ) : null}
            {saveError ? <ErrorMessage message={saveError} /> : null}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfigOpen(false)}>
                Cancel
              </Button>
              <Button
                onClick={() => saveMutation.mutate(form)}
                loading={saveMutation.isPending}
              >
                Save monitoring
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </Card>
  );
}
