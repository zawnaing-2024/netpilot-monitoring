import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { AlertTriangle, CheckCircle2, X } from "lucide-react";
import { api, type Alert } from "../lib/api";
import { playAlertSound, primeAlertSound, type AlertSound } from "../lib/alertSound";
import { showDesktopAlert } from "../lib/desktopAlerts";

const SEEN_KEY = "netpilot:seen-alerts";
const SEEN_LIMIT = 400;
const TOAST_MS = 15000;
const MAX_TOASTS = 3;

const NOTIFY_RULES = new Set([
  "device_unreachable",
  "cpu_high",
  "memory_high",
  "interface_down",
  "interface_errors",
  "fiber_rx_loss",
  "fiber_rx_low",
  "fiber_tx_fault",
  "upstream_degraded",
  "link_utilization",
  "link_capacity_exceeded",
]);

const RECOVERY_RULES = new Set([
  "interface_down",
  "device_unreachable",
  "upstream_degraded",
  "link_capacity_exceeded",
]);

type Toast = { key: string; alert: Alert; recovery: boolean };

function readSeen(): Set<number> | null {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return new Set(parsed.filter((id): id is number => typeof id === "number"));
  } catch {
    return null;
  }
}

function writeSeen(ids: Set<number>) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...ids].slice(-SEEN_LIMIT)));
  } catch {
    /* private mode or storage disabled */
  }
}

function shouldAnnounce(alert: Alert) {
  return alert.severity === "critical" || NOTIFY_RULES.has(alert.rule);
}

function soundFor(batch: Alert[]): AlertSound {
  if (batch.some((alert) => alert.severity === "critical")) return "critical";
  if (batch.some((alert) => alert.rule === "interface_down")) return "down";
  return "warning";
}

function recoveryHeadline(alert: Alert) {
  switch (alert.rule) {
    case "interface_down":
      return "Interface is up again";
    case "device_unreachable":
      return "Router is reachable again";
    case "upstream_degraded":
      return "Upstream recovered";
    case "link_capacity_exceeded":
      return "Back within purchased capacity";
    default:
      return "Alert resolved";
  }
}

function recoveryMessage(alert: Alert) {
  if (alert.rule === "interface_down") return alert.title.replace(" is down", " is up");
  if (alert.rule === "device_unreachable") return alert.title.replace(" is unreachable", " is reachable again");
  if (alert.rule === "upstream_degraded") return alert.title.replace(" degraded", " recovered");
  if (alert.rule === "link_capacity_exceeded")
    return alert.title.split(" — ")[0].replace(" over purchased capacity", " is back within purchased capacity");
  return alert.title;
}

export default function AlertNotifier({ soundEnabled }: { soundEnabled: boolean }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seenRef = useRef<Set<number> | null>(readSeen());
  const resolvedSinceRef = useRef<number>(Date.now());

  const alertsQuery = useQuery({
    queryKey: ["alert-notifier"],
    queryFn: () => api.alerts.list({ status: "open", limit: 50 }),
    refetchInterval: 20000,
    refetchOnWindowFocus: true,
    staleTime: 10000,
  });

  const resolvedQuery = useQuery({
    queryKey: ["alert-notifier-resolved"],
    queryFn: () => api.alerts.list({ status: "resolved", limit: 50 }),
    refetchInterval: 20000,
    refetchOnWindowFocus: true,
    staleTime: 10000,
  });

  useEffect(() => {
    const unlock = () => primeAlertSound();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  const announce = (batch: Toast[]) => {
    if (!batch.length) return;
    setToasts((current) => [...batch, ...current].slice(0, MAX_TOASTS));
    const recovery = batch.every((toast) => toast.recovery);
    if (document.visibilityState === "visible") {
      if (soundEnabled) playAlertSound(recovery ? "up" : soundFor(batch.map((toast) => toast.alert)));
    } else {
      batch.forEach((toast) => {
        const alert = toast.alert;
        showDesktopAlert({
          id: alert.id,
          title: toast.recovery ? recoveryHeadline(alert) : alert.title,
          message: toast.recovery ? recoveryMessage(alert) : alert.message,
          severity: toast.recovery ? "info" : alert.severity,
        });
      });
    }
    for (const toast of batch) {
      window.setTimeout(() => {
        setToasts((current) => current.filter((entry) => entry.key !== toast.key));
      }, TOAST_MS);
    }
  };

  useEffect(() => {
    const alerts = alertsQuery.data;
    if (!alerts?.length) return;

    if (seenRef.current === null) {
      seenRef.current = new Set(alerts.map((alert) => alert.id));
      writeSeen(seenRef.current);
      announce(
        alerts
          .filter(shouldAnnounce)
          .slice(0, MAX_TOASTS)
          .map((alert) => ({ key: `a-${alert.id}`, alert, recovery: false }))
      );
      return;
    }

    const seen = seenRef.current;
    const unseen = alerts.filter((alert) => !seen.has(alert.id));
    if (!unseen.length) return;
    unseen.forEach((alert) => seen.add(alert.id));
    writeSeen(seen);
    announce(
      unseen
        .filter(shouldAnnounce)
        .map((alert) => ({ key: `a-${alert.id}`, alert, recovery: false }))
    );
  }, [alertsQuery.data, soundEnabled]);

  useEffect(() => {
    const alerts = resolvedQuery.data;
    if (!alerts?.length) return;
    const since = resolvedSinceRef.current;
    const now = Date.now();
    resolvedSinceRef.current = now;
    const fresh = alerts.filter((alert) => {
      if (!RECOVERY_RULES.has(alert.rule) || !alert.resolved_at) return false;
      const resolvedAt = Date.parse(alert.resolved_at);
      return Number.isFinite(resolvedAt) && resolvedAt > since;
    });
    announce(fresh.map((alert) => ({ key: `r-${alert.id}`, alert, recovery: true })));
  }, [resolvedQuery.data, soundEnabled]);

  const dismiss = (key: string) => setToasts((current) => current.filter((toast) => toast.key !== key));

  if (!toasts.length) return null;

  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(390px,calc(100vw-2rem))] flex-col gap-2">
      {toasts.map(({ key, alert, recovery }) => {
        const critical = alert.severity === "critical" && !recovery;
        const tone = recovery ? "emerald" : critical ? "rose" : "amber";
        return (
          <div
            key={key}
            role="status"
            className={clsx(
              "pointer-events-auto animate-fade-in rounded-lg border bg-panel px-3.5 py-3 shadow-2xl",
              recovery
                ? "border-emerald-500/50"
                : critical
                  ? "border-rose-500/50"
                  : "border-amber-400/50"
            )}
          >
            <div className="flex items-start gap-2.5">
              <span
                className={clsx(
                  "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full",
                  tone === "emerald"
                    ? "bg-emerald-500/15 text-emerald-300"
                    : tone === "rose"
                      ? "bg-rose-500/15 text-rose-300"
                      : "bg-amber-400/15 text-amber-300"
                )}
              >
                {recovery ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-slate-100">
                  {recovery ? recoveryHeadline(alert) : alert.title}
                </p>
                <p className="mt-1 line-clamp-3 text-[11px] leading-relaxed text-slate-400">
                  {recovery ? recoveryMessage(alert) : alert.message}
                </p>
                <div className="mt-2 flex items-center justify-between gap-2 text-[10px]">
                  <span className="truncate text-slate-500">
                    {alert.device_name ?? alert.site_name ?? "Network"}
                  </span>
                  <Link
                    to="/alerts"
                    onClick={() => dismiss(key)}
                    className="shrink-0 font-medium text-accent hover:underline"
                  >
                    View alerts
                  </Link>
                </div>
              </div>
              <button
                type="button"
                onClick={() => dismiss(key)}
                aria-label="Dismiss alert notification"
                className="rounded p-1 text-slate-500 transition hover:bg-panel2 hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
