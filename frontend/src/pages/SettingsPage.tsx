import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Bell,
  Bot,
  Cable,
  Cpu,
  FileText,
  Info,
  Mail,
  MemoryStick,
  Play,
  RotateCcw,
  Save,
  Search,
  Send,
  Shield,
  UserCircle2,
  Volume2,
} from "lucide-react";
import {
  api,
  ApiError,
  isAdmin,
  type AppSettings,
  type NotificationSettings,
  type NotificationTestResult,
  type ReportSettings,
} from "../lib/api";
import { UserManagement } from "../components/UserManagement";
import { usePermissions } from "../lib/permissions";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorMessage,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
  SuccessMessage,
  Toggle,
} from "../components/ui";
import { playAlertSequence, playAlertSound, primeAlertSound, type AlertSound } from "../lib/alertSound";

const SOUND_TONES: { kind: AlertSound; label: string; hint: string; sample: (router: string) => string }[] = [
  {
    kind: "critical",
    label: "Critical",
    hint: "High CPU/memory, fiber loss",
    sample: (router) => `CPU critical on ${router}`,
  },
  {
    kind: "down",
    label: "Interface down",
    hint: "Descending alarm",
    sample: (router) => `Interface ether5 is down on ${router}`,
  },
  {
    kind: "up",
    label: "Interface up",
    hint: "Recovery chime",
    sample: (router) => `Interface ether5 is up on ${router}`,
  },
  {
    kind: "warning",
    label: "Warning",
    hint: "Errors, packet loss",
    sample: (router) => `Upstream 1.1.1.1 degraded on ${router}`,
  },
];

// down/up share a slot so the preview reads as the same event recovering.
const SOUND_DEVICE_SLOT: Record<AlertSound, number> = { critical: 0, down: 1, up: 1, warning: 2 };

const DEFAULT_THRESHOLDS: AppSettings["thresholds"] = {
  cpu_warning: 85,
  cpu_critical: 95,
  memory_warning: 90,
  memory_critical: 97,
  alert_on_interface_down: true,
  alert_on_interface_errors: true,
  alert_on_fiber_power: true,
  fiber_rx_warning_dbm: -20,
  fiber_rx_critical_dbm: -27,
  offline_after_failures: 2,
  alert_on_link_utilization: true,
  link_util_warning_pct: 70,
  link_util_critical_pct: 90,
};

export default function SettingsPage() {
  const queryClient = useQueryClient();
  const admin = isAdmin();
  const { permissions } = usePermissions();
  const canManageSettings = permissions.settings_manage;
  const [thresholds, setThresholds] = useState<AppSettings["thresholds"] | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<NotificationSettings | null>(null);
  const [notificationError, setNotificationError] = useState<string | null>(null);
  const [notificationSaved, setNotificationSaved] = useState(false);
  const [testResults, setTestResults] = useState<NotificationTestResult[] | null>(null);
  const [discoveredChats, setDiscoveredChats] = useState<
    { id: string; title: string; type: string }[] | null
  >(null);
  const [reports, setReports] = useState<ReportSettings | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportSaved, setReportSaved] = useState(false);
  const [playingTone, setPlayingTone] = useState<AlertSound | null>(null);
  const sequenceTimers = useRef<number[]>([]);

  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: api.settings.get });
  const meQuery = useQuery({ queryKey: ["me"], queryFn: api.me });
  const devicesQuery = useQuery({ queryKey: ["devices", "sound-test"], queryFn: () => api.devices.list() });
  const sitesQuery = useQuery({
    queryKey: ["sites", "notification-groups"],
    queryFn: api.sites.list,
    enabled: notifications?.telegram_enabled ?? false,
  });

  useEffect(() => {
    if (settingsQuery.data) {
      setThresholds(settingsQuery.data.thresholds);
      setNotifications(settingsQuery.data.notifications);
      setReports(settingsQuery.data.reports);
    }
  }, [settingsQuery.data]);

  const soundRouter = (kind: AlertSound) => {
    const devices = devicesQuery.data ?? [];
    if (!devices.length) return "Network";
    return devices[SOUND_DEVICE_SLOT[kind] % devices.length].name;
  };

  const clearSequenceTimers = () => {
    sequenceTimers.current.forEach((id) => window.clearTimeout(id));
    sequenceTimers.current = [];
  };

  useEffect(() => () => clearSequenceTimers(), []);

  const playAllTones = () => {
    clearSequenceTimers();
    primeAlertSound();
    const timing = playAlertSequence(SOUND_TONES.map((tone) => tone.kind));
    for (const step of timing) {
      sequenceTimers.current.push(window.setTimeout(() => setPlayingTone(step.kind), step.delay_ms));
    }
    const last = timing[timing.length - 1];
    if (last) {
      sequenceTimers.current.push(
        window.setTimeout(() => setPlayingTone(null), last.delay_ms + last.duration_ms + 250)
      );
    }
  };

  const playSingleTone = (kind: AlertSound) => {
    clearSequenceTimers();
    setPlayingTone(null);
    primeAlertSound();
    playAlertSound(kind);
  };

  const saveMutation = useMutation({
    mutationFn: (body: AppSettings["thresholds"]) => api.settings.updateThresholds(body),
    onSuccess: () => {
      setValidationError(null);
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (err) =>
      setValidationError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Save failed"),
  });

  const update = <K extends keyof AppSettings["thresholds"]>(key: K, value: AppSettings["thresholds"][K]) => {
    setThresholds((current) => (current ? { ...current, [key]: value } : current));
    setValidationError(null);
  };

  const notificationSave = useMutation({
    mutationFn: (body: NotificationSettings) => api.settings.updateNotifications(body),
    onSuccess: (data) => {
      setNotifications(data.notifications);
      setNotificationError(null);
      setNotificationSaved(true);
      setTestResults(null);
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (err) =>
      setNotificationError(
        err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Save failed"
      ),
  });

  const notificationTest = useMutation({
    mutationFn: () => api.settings.testNotifications(),
    onSuccess: (data) => {
      setTestResults(data.results);
      setNotificationError(null);
    },
    onError: (err) =>
      setNotificationError(
        err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Test failed"
      ),
  });

  const updateNotification = <K extends keyof NotificationSettings>(key: K, value: NotificationSettings[K]) => {
    setNotifications((current) => (current ? { ...current, [key]: value } : current));
    setNotificationError(null);
    setNotificationSaved(false);
    setTestResults(null);
  };

  const updateSiteChat = (siteId: number, chat: string) => {
    setNotifications((current) =>
      current
        ? {
            ...current,
            telegram_site_chats: { ...(current.telegram_site_chats ?? {}), [String(siteId)]: chat },
          }
        : current
    );
    setNotificationError(null);
    setNotificationSaved(false);
    setTestResults(null);
  };

  const telegramChats = useMutation({
    mutationFn: () => api.settings.telegramChats(),
    onSuccess: (data) => {
      setDiscoveredChats(data.chats);
      setNotificationError(null);
    },
    onError: (err) =>
      setNotificationError(
        err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Could not load chats"
      ),
  });

  const reportSave = useMutation({
    mutationFn: (body: ReportSettings) => api.settings.updateReports(body),
    onSuccess: (data) => {
      setReports(data.reports);
      setReportError(null);
      setReportSaved(true);
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (err) =>
      setReportError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Save failed"),
  });

  const updateReport = <K extends keyof ReportSettings>(key: K, value: ReportSettings[K]) => {
    setReports((current) => (current ? { ...current, [key]: value } : current));
    setReportError(null);
    setReportSaved(false);
  };

  const saveReports = () => {
    if (!reports) return;
    if (reports.hour_utc < 0 || reports.hour_utc > 23) {
      setReportError("Send hour must be between 0 and 23 UTC.");
      return;
    }
    if (reports.bandwidth_telegram && !reports.bandwidth_half_hourly && !reports.bandwidth_hourly) {
      setReportError("Choose the 30-minute report, the hourly report, or both.");
      return;
    }
    reportSave.mutate(reports);
  };

  const saveNotifications = () => {
    if (!notifications) return;
    if (notifications.enabled && !notifications.telegram_enabled && !notifications.email_enabled) {
      setNotificationError("Enable Telegram, email, or both.");
      return;
    }
    if (notifications.telegram_enabled) {
      if (!notifications.telegram_chat_id.trim()) {
        setNotificationError("Telegram needs a chat ID.");
        return;
      }
      if (!notifications.telegram_bot_token.trim() && !notifications.telegram_bot_token_set) {
        setNotificationError("Telegram needs a bot token.");
        return;
      }
    }
    if (
      notifications.email_enabled &&
      (!notifications.smtp_host.trim() ||
        !notifications.smtp_from.trim() ||
        (!notifications.smtp_to.trim() && !notifications.email_all_users))
    ) {
      setNotificationError("Email needs an SMTP host, sender and at least one recipient or every portal user.");
      return;
    }
    notificationSave.mutate(notifications);
  };

  const save = () => {
    if (!thresholds) return;
    if (
      thresholds.cpu_warning >= thresholds.cpu_critical ||
      thresholds.memory_warning >= thresholds.memory_critical
    ) {
      setValidationError("Warning thresholds must be lower than critical thresholds.");
      return;
    }
    if (thresholds.fiber_rx_warning_dbm <= thresholds.fiber_rx_critical_dbm) {
      setValidationError("Fiber RX warning must be above (less negative than) the critical threshold.");
      return;
    }
    if (thresholds.offline_after_failures < 1) {
      setValidationError("Offline failures must be at least 1.");
      return;
    }
    if (thresholds.link_util_warning_pct >= thresholds.link_util_critical_pct) {
      setValidationError("Link utilization warning must be lower than the critical threshold.");
      return;
    }
    saveMutation.mutate(thresholds);
  };

  const settings = settingsQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Configuration"
        title="Settings"
        description="Thresholds drive alert generation and the troubleshooting engine. Changes take effect on the next poll cycle."
      />

      {!admin ? (
        canManageSettings ? (
          <div className="rounded-md border border-line bg-panel2 px-4 py-3 text-xs leading-relaxed text-slate-400">
            <span className="font-semibold text-slate-200">Limited edit access.</span> You can change resource
            thresholds, alerting behavior, fiber optics and notification channels. Scheduled reports and user
            management stay with a super admin.
          </div>
        ) : (
          <div className="rounded-md border border-line bg-panel2 px-4 py-3 text-xs leading-relaxed text-slate-400">
            <span className="font-semibold text-slate-200">Read-only view.</span> A super admin manages thresholds,
            notification channels, reports and user accounts. Your role can view this page but cannot change anything.
          </div>
        )
      ) : null}

      {settingsQuery.isLoading ? <LoadingBlock label="Loading settings…" /> : null}
      {settingsQuery.isError ? (
        <ErrorMessage
          message={settingsQuery.error instanceof Error ? settingsQuery.error.message : "Could not load settings"}
        />
      ) : null}

      {settings && thresholds && notifications ? (
        <div
          className={
            admin
              ? "grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]"
              : "grid gap-4"
          }
        >
          <div className="space-y-4">
            <fieldset
              disabled={!canManageSettings}
              className="min-w-0 space-y-4 [&_button:disabled]:cursor-not-allowed [&_button:disabled]:opacity-60"
            >
              <Card>
                <CardHeader
                  title={
                    <span className="flex items-center gap-2">
                      <Cpu className="h-4 w-4 text-slate-400" /> Resource thresholds
                    </span>
                  }
                  subtitle="Percentage utilization that triggers warning and critical alerts"
                />
                <div className="grid gap-4 px-5 py-5 sm:grid-cols-2">
                  <Field label="CPU warning %" hint="Alert when CPU crosses this level.">
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={thresholds.cpu_warning}
                      onChange={(event) => update("cpu_warning", Number(event.target.value))}
                    />
                  </Field>
                  <Field label="CPU critical %" hint="Critical alerts open incidents automatically.">
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={thresholds.cpu_critical}
                      onChange={(event) => update("cpu_critical", Number(event.target.value))}
                    />
                  </Field>
                  <Field label="Memory warning %">
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={thresholds.memory_warning}
                      onChange={(event) => update("memory_warning", Number(event.target.value))}
                    />
                  </Field>
                  <Field label="Memory critical %">
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={thresholds.memory_critical}
                      onChange={(event) => update("memory_critical", Number(event.target.value))}
                    />
                  </Field>
                </div>
              </Card>

              <Card>
                <CardHeader
                  title={
                    <span className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-300" /> Alerting behavior
                    </span>
                  }
                  subtitle="Control which conditions generate alerts"
                />
                <div className="space-y-3 px-5 py-5">
                  <Toggle
                    checked={thresholds.alert_on_interface_down}
                    onChange={(value) => update("alert_on_interface_down", value)}
                    label="Alert when an interface goes down"
                    description="Raises a warning alert for enabled interfaces that stop running."
                  />
                  <Toggle
                    checked={thresholds.alert_on_interface_errors}
                    onChange={(value) => update("alert_on_interface_errors", value)}
                    label="Alert on interface errors or drops"
                    description="Raises a warning when error counters increase on an interface."
                  />
                  <Toggle
                    checked={thresholds.alert_on_link_utilization}
                    onChange={(value) => update("alert_on_link_utilization", value)}
                    label="Alert when the upstream link nears capacity"
                    description="Compares upstream traffic with the negotiated link speed on the monitored interface."
                  />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Link utilization warning %" hint="Warn when traffic crosses this share of link speed.">
                      <Input
                        type="number"
                        min={1}
                        max={100}
                        value={thresholds.link_util_warning_pct}
                        onChange={(event) => update("link_util_warning_pct", Number(event.target.value))}
                      />
                    </Field>
                    <Field label="Link utilization critical %" hint="Critical alerts open incidents automatically.">
                      <Input
                        type="number"
                        min={1}
                        max={100}
                        value={thresholds.link_util_critical_pct}
                        onChange={(event) => update("link_util_critical_pct", Number(event.target.value))}
                      />
                    </Field>
                  </div>
                  <Field
                    label="Consecutive poll failures before offline"
                    hint="Each device is polled on its own interval. Alerts auto-resolve when the condition clears."
                  >
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      value={thresholds.offline_after_failures}
                      onChange={(event) => update("offline_after_failures", Number(event.target.value))}
                    />
                  </Field>
                </div>
              </Card>

              <Card>
                <CardHeader
                  title={
                    <span className="flex items-center gap-2">
                      <Cable className="h-4 w-4 text-slate-400" /> Fiber optics
                    </span>
                  }
                  subtitle="SFP receive power thresholds — lower (more negative) dBm means a weaker signal"
                />
                <div className="space-y-3 px-5 py-5">
                  <Toggle
                    checked={thresholds.alert_on_fiber_power}
                    onChange={(value) => update("alert_on_fiber_power", value)}
                    label="Alert on fiber optical power"
                    description="Warns when SFP receive power drops and opens a critical alert for RX loss, TX fault or signal below the critical level."
                  />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="RX warning dBm" hint="Alert when receive power is at or below this value.">
                      <Input
                        type="number"
                        step="0.5"
                        min={-50}
                        max={5}
                        value={thresholds.fiber_rx_warning_dbm}
                        onChange={(event) => update("fiber_rx_warning_dbm", Number(event.target.value))}
                      />
                    </Field>
                    <Field label="RX critical dBm" hint="Critical alerts open incidents automatically.">
                      <Input
                        type="number"
                        step="0.5"
                        min={-50}
                        max={5}
                        value={thresholds.fiber_rx_critical_dbm}
                        onChange={(event) => update("fiber_rx_critical_dbm", Number(event.target.value))}
                      />
                    </Field>
                  </div>
                </div>
              </Card>

              <Card>
                <CardHeader
                  title={
                    <span className="flex items-center gap-2">
                      <Bell className="h-4 w-4 text-slate-400" /> Notifications
                    </span>
                  }
                  subtitle="Telegram or email for interface up/down, CPU/memory pressure, errors, fiber and packet-loss alerts"
                  actions={
                    <Badge tone={notifications.enabled ? "success" : "muted"} dot>
                      {notifications.enabled ? "enabled" : "off"}
                    </Badge>
                  }
                />
                <div className="space-y-3 px-5 py-5">
                  <Toggle
                    checked={notifications.enabled}
                    onChange={(value) => updateNotification("enabled", value)}
                    label="Enable alert notifications"
                    description="Sends one message when an alert opens (or recovers) on any router: interface down/up, unreachable, CPU/memory, link congestion, fiber RX loss/TX fault/low power and upstream packet loss. Telegram can route each site's routers to its own group. In-app toasts and sounds already reach every signed-in user; Telegram and email go to the recipients configured here."
                  />

                  {notifications.enabled ? (
                    <div className="space-y-3">
                      <Toggle
                        checked={notifications.telegram_enabled}
                        onChange={(value) => updateNotification("telegram_enabled", value)}
                        label="Telegram"
                        description="Message a chat or channel through the Telegram Bot API."
                      />
                      {notifications.telegram_enabled ? (
                        <div className="ml-3 grid gap-3 border-l border-line/60 pb-1 pl-3 sm:grid-cols-2">
                          <Field
                            label="Bot token"
                            hint={
                              notifications.telegram_bot_token_set
                                ? "A token is saved — leave blank to keep it."
                                : "Create a bot with @BotFather."
                            }
                          >
                            <Input
                              type="password"
                              autoComplete="off"
                              placeholder={
                                notifications.telegram_bot_token_set ? "Saved — leave blank" : "123456789:AA…"
                              }
                              value={notifications.telegram_bot_token}
                              onChange={(event) => updateNotification("telegram_bot_token", event.target.value)}
                            />
                          </Field>
                          <Field
                            label="Default chat ID"
                            hint="Used for routers without a site group. Numeric chat id or @channel username."
                          >
                            <Input
                              placeholder="-1001234567890"
                              value={notifications.telegram_chat_id}
                              onChange={(event) => updateNotification("telegram_chat_id", event.target.value)}
                            />
                          </Field>
                          <div className="space-y-3 rounded-md border border-line/60 bg-panel2/30 p-3 sm:col-span-2">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <p className="text-xs font-medium text-slate-300">Telegram groups by site</p>
                                <p className="text-[11px] leading-relaxed text-slate-500">
                                  Alerts for routers in a site go to that site's group, so locations can have
                                  separate chats. Add the bot to the group first, post any message there, then find
                                  its chat ID. Blank uses the default chat.
                                </p>
                              </div>
                              <Button
                                variant="ghost"
                                onClick={() => telegramChats.mutate()}
                                loading={telegramChats.isPending}
                              >
                                <Search className="h-3.5 w-3.5" /> Find chat IDs
                              </Button>
                            </div>
                            {sitesQuery.data?.length ? (
                              <div className="grid gap-3 sm:grid-cols-2">
                                {sitesQuery.data.map((site) => (
                                  <Field
                                    key={site.id}
                                    label={site.name}
                                    hint={site.location || "Uses the default chat"}
                                  >
                                    <Input
                                      placeholder="Use default chat"
                                      value={notifications.telegram_site_chats?.[String(site.id)] ?? ""}
                                      onChange={(event) => updateSiteChat(site.id, event.target.value)}
                                    />
                                  </Field>
                                ))}
                              </div>
                            ) : (
                              <p className="text-[11px] text-slate-500">
                                No sites yet — routers without a site use the default chat.
                              </p>
                            )}
                            {discoveredChats?.length ? (
                              <div className="space-y-1">
                                <p className="text-[11px] font-medium text-slate-400">
                                  Recent chats seen by the bot — copy an ID into a site row:
                                </p>
                                <div className="max-h-32 space-y-0.5 overflow-y-auto text-[11px] text-slate-500">
                                  {discoveredChats.map((chat) => (
                                    <p key={chat.id} className="select-all">
                                      {chat.title || chat.type} · <span className="text-slate-300">{chat.id}</span>
                                    </p>
                                  ))}
                                </div>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      ) : null}

                      <Toggle
                        checked={notifications.email_enabled}
                        onChange={(value) => updateNotification("email_enabled", value)}
                        label="Email (SMTP)"
                        description="Plain-text email through your own SMTP server."
                      />
                      {notifications.email_enabled ? (
                        <div className="ml-3 space-y-3 border-l border-line/60 pb-1 pl-3">
                          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_120px]">
                            <Field label="SMTP host">
                              <Input
                                placeholder="smtp.example.com"
                                value={notifications.smtp_host}
                                onChange={(event) => updateNotification("smtp_host", event.target.value)}
                              />
                            </Field>
                            <Field label="Port" hint="465 uses implicit SSL.">
                              <Input
                                type="number"
                                min={1}
                                max={65535}
                                value={notifications.smtp_port}
                                onChange={(event) => updateNotification("smtp_port", Number(event.target.value))}
                              />
                            </Field>
                          </div>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <Field label="From">
                              <Input
                                type="email"
                                placeholder="netpilot@example.com"
                                value={notifications.smtp_from}
                                onChange={(event) => updateNotification("smtp_from", event.target.value)}
                              />
                            </Field>
                            <Field label="To" hint="Comma-separated recipients.">
                              <Input
                                placeholder="noc@example.com, ops@example.com"
                                value={notifications.smtp_to}
                                onChange={(event) => updateNotification("smtp_to", event.target.value)}
                              />
                            </Field>
                          </div>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <Field label="Username" hint="Leave empty if the server allows no auth.">
                              <Input
                                autoComplete="off"
                                value={notifications.smtp_username}
                                onChange={(event) => updateNotification("smtp_username", event.target.value)}
                              />
                            </Field>
                            <Field
                              label="Password"
                              hint={notifications.smtp_password_set ? "Saved — leave blank to keep it." : undefined}
                            >
                              <Input
                                type="password"
                                autoComplete="new-password"
                                placeholder={notifications.smtp_password_set ? "Saved — leave blank" : ""}
                                value={notifications.smtp_password}
                                onChange={(event) => updateNotification("smtp_password", event.target.value)}
                              />
                            </Field>
                          </div>
                          <label className="flex items-center gap-2 text-xs text-slate-400">
                            <input
                              type="checkbox"
                              className="h-3.5 w-3.5 accent-accent"
                              checked={notifications.smtp_tls}
                              onChange={(event) => updateNotification("smtp_tls", event.target.checked)}
                            />
                            Use STARTTLS (ignored on port 465)
                          </label>
                          {admin ? (
                            <label className="flex items-start gap-2 text-xs text-slate-400">
                              <input
                                type="checkbox"
                                className="mt-0.5 h-3.5 w-3.5 accent-accent"
                                checked={notifications.email_all_users}
                                onChange={(event) => updateNotification("email_all_users", event.target.checked)}
                              />
                              <span>
                                Email every portal user
                                <span className="block text-[11px] text-slate-500">
                                  Adds the email on each user account to alert, test and scheduled report emails.
                                </span>
                              </span>
                            </label>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  <div
                    className={`flex flex-wrap items-center gap-3 pt-1 ${
                      admin ? "justify-between" : "justify-end"
                    }`}
                  >
                    {admin ? (
                      <Button
                        variant="ghost"
                        onClick={() => notificationTest.mutate()}
                        loading={notificationTest.isPending}
                        disabled={!notifications.enabled}
                      >
                        <Send className="h-4 w-4" /> Send test
                      </Button>
                    ) : null}
                    <Button onClick={saveNotifications} loading={notificationSave.isPending}>
                      <Save className="h-4 w-4" /> Save notifications
                    </Button>
                  </div>
                  <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
                    <Mail className="h-3 w-3" /> Secrets are encrypted at rest and never returned by the API. Tests use
                    the saved configuration and also message each configured site group.
                  </p>

                  {testResults?.length ? (
                    <div className="space-y-2">
                      {testResults.map((result) => (
                        <div
                          key={result.channel}
                          className="flex items-start gap-2 rounded-md border border-line/70 bg-panel2/50 px-3 py-2 text-xs"
                        >
                          <Badge tone={result.ok ? "success" : "danger"}>{result.ok ? "sent" : "failed"}</Badge>
                          <div>
                            <p className="font-medium capitalize text-slate-300">{result.channel}</p>
                            <p className="text-slate-500">{result.detail}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {notificationError ? <ErrorMessage message={notificationError} /> : null}
                  {notificationSaved && !notificationSave.isPending ? (
                    <SuccessMessage message="Notification settings saved. Alerts will be delivered on the next event." />
                  ) : null}
                </div>
              </Card>

            </fieldset>
            {admin ? (
            <Card>
              <CardHeader
                title={
                  <span className="flex items-center gap-2">
                    <Volume2 className="h-4 w-4 text-slate-400" /> Alert sound test
                  </span>
                }
                subtitle="Play each in-portal tone with the router a matching alert would name, exactly as the toast shows it"
              />
              <div className="space-y-3 px-5 py-5">
                <button
                  type="button"
                  onClick={playAllTones}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-accent/40 bg-accent/10 px-3 py-2 text-xs font-medium text-accent transition hover:border-accent/60 hover:bg-accent/15"
                >
                  <Play className="h-3.5 w-3.5" />
                  Play all four tones in sequence
                </button>
                <div className="space-y-1.5">
                  {SOUND_TONES.map((tone) => {
                    const routerName = soundRouter(tone.kind);
                    const playing = playingTone === tone.kind;
                    return (
                      <button
                        key={tone.kind}
                        type="button"
                        onClick={() => playSingleTone(tone.kind)}
                        className={`group flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left transition ${
                          playing
                            ? "border-accent/60 bg-accent/[0.08]"
                            : "border-line bg-panel2/60 hover:border-accent/50 hover:bg-panel2"
                        }`}
                      >
                        <span
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition ${
                            playing ? "bg-accent/20 text-accent" : "bg-accent/10 text-accent group-hover:bg-accent/20"
                          }`}
                        >
                          <Play className="h-3 w-3" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-medium text-slate-200">{tone.label}</span>
                          <span className="mt-0.5 block truncate text-[11px] text-slate-500">
                            {tone.sample(routerName)}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="block text-[10px] font-medium text-slate-400">{routerName}</span>
                          <span className="block text-[10px] text-slate-600">{tone.hint}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs leading-relaxed text-slate-500">
                  Play all four back to back to compare, or click a row to hear it alone. Titles and router names mirror
                  real alert toasts, using routers from your fleet (down and up preview the same router). The speaker
                  button in the header mutes live chimes only — this test always plays, at the browser/system volume.
                </p>
              </div>
            </Card>
            ) : null}

            {admin ? (
            <div className="min-w-0 space-y-4">
              {reports ? (
                <Card>
                  <CardHeader
                    title={
                      <span className="flex items-center gap-2">
                        <FileText className="h-4 w-4 text-slate-400" /> Scheduled reports
                      </span>
                    }
                    subtitle="Daily or weekly email summary plus 30-minute and hourly Telegram bandwidth snapshots"
                    actions={
                      <Badge
                        tone={reports.enabled || reports.bandwidth_telegram ? "success" : "muted"}
                        dot
                      >
                        {reports.enabled || reports.bandwidth_telegram ? "enabled" : "off"}
                      </Badge>
                    }
                  />
                  <div className="space-y-3 px-5 py-5">
                    <Toggle
                      checked={reports.enabled}
                      onChange={(value) => updateReport("enabled", value)}
                      label="Email a report automatically"
                      description="Sends through the SMTP server configured under Notifications. A CSV version is always available on the Reports page."
                    />
                    {reports.enabled ? (
                      <div className="grid gap-3 sm:grid-cols-[160px_120px]">
                        <Field label="Frequency" hint="Weekly reports cover the last 7 days.">
                          <Select
                            value={reports.frequency}
                            onChange={(event) =>
                              updateReport("frequency", event.target.value as ReportSettings["frequency"])
                            }
                          >
                            <option value="daily">Daily</option>
                            <option value="weekly">Weekly (Monday)</option>
                          </Select>
                        </Field>
                        <Field label="Send hour (UTC)" hint="0–23">
                          <Input
                            type="number"
                            min={0}
                            max={23}
                            value={reports.hour_utc}
                            onChange={(event) => updateReport("hour_utc", Number(event.target.value))}
                          />
                        </Field>
                        <Field
                          label="Recipients"
                          className="sm:col-span-2"
                          hint="Comma-separated. Leave empty to use the notification recipients."
                        >
                          <Input
                            placeholder="noc@example.com, ops@example.com"
                            value={reports.recipients}
                            onChange={(event) => updateReport("recipients", event.target.value)}
                          />
                        </Field>
                      </div>
                    ) : null}
                    <div className="space-y-3 border-t border-line pt-3">
                      <Toggle
                        checked={reports.bandwidth_telegram}
                        onChange={(value) => updateReport("bandwidth_telegram", value)}
                        label="Telegram upstream bandwidth reports"
                        description="Per-router downlink/uplink rates, window averages, peaks and capacity utilization, sent to the Telegram chat or per-site groups configured under Notifications."
                      />
                      {reports.bandwidth_telegram ? (
                        <div className="grid gap-2 sm:grid-cols-2">
                          <Toggle
                            checked={reports.bandwidth_half_hourly}
                            onChange={(value) => updateReport("bandwidth_half_hourly", value)}
                            label="Every 30 minutes"
                            description="At :00 UTC, covering the last 30 minutes."
                          />
                          <Toggle
                            checked={reports.bandwidth_hourly}
                            onChange={(value) => updateReport("bandwidth_hourly", value)}
                            label="Every hour"
                            description="At :30 UTC (top of the hour at UTC+6:30), covering the last 60 minutes."
                          />
                        </div>
                      ) : null}
                      <p className="text-[11px] leading-relaxed text-slate-500">
                        Each enabled interval sends its own message: the hourly snapshot at :30 UTC (top of the hour in
                        Myanmar) and the 30-minute snapshot at :00 UTC. Routers with their own site group are split out
                        automatically.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <span className="text-[11px] text-slate-500">
                        {reports.last_sent
                          ? `Last sent ${reports.last_sent}`
                          : "Nothing sent yet from this server."}
                      </span>
                      <Button onClick={saveReports} loading={reportSave.isPending}>
                        <Save className="h-4 w-4" /> Save reports
                      </Button>
                    </div>
                    <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
                      <Mail className="h-3 w-3" /> Email reports need SMTP; bandwidth reports need Telegram. Both are
                      configured under Notifications.
                    </p>
                    {reportError ? <ErrorMessage message={reportError} /> : null}
                    {reportSaved && !reportSave.isPending ? (
                      <SuccessMessage message="Report schedule saved. Email is checked every 10 minutes; bandwidth snapshots run at :00 and :30 UTC." />
                    ) : null}
                  </div>
                </Card>
              ) : null}
            </div>
            ) : null}

            {canManageSettings ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" onClick={() => setThresholds(DEFAULT_THRESHOLDS)}>
                      <RotateCcw className="h-4 w-4" /> Reset defaults
                    </Button>
                    <span className="text-[11px] text-slate-500">Saved on this server, not per user.</span>
                  </div>
                  <Button onClick={save} loading={saveMutation.isPending}>
                    <Save className="h-4 w-4" /> Save settings
                  </Button>
                </div>

                {validationError ? <ErrorMessage message={validationError} /> : null}
                {saveMutation.isSuccess && !saveMutation.isPending ? (
                  <SuccessMessage message="Settings saved. New thresholds apply from the next poll." />
                ) : null}
              </>
            ) : null}
          </div>

          {admin ? (
          <div className="space-y-4">
            <Card>
              <CardHeader
                title={
                  <span className="flex items-center gap-2">
                    <Bot className="h-4 w-4 text-slate-400" /> AI provider
                  </span>
                }
                actions={<Badge tone="muted" dot>not configured</Badge>}
                subtitle="Read-only for this deployment"
              />
              <div className="space-y-2.5 px-5 py-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Provider</span>
                  <span className="font-mono text-slate-300">{settings.ai.provider}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Model</span>
                  <span className="font-mono text-slate-300">{settings.ai.model || "—"}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Enabled</span>
                  <span className="font-mono text-slate-300">{String(settings.ai.enabled)}</span>
                </div>
                <p className="pt-1 text-[11px] leading-relaxed text-slate-500">{settings.ai.note}</p>
                <Link
                  to="/troubleshoot"
                  className="inline-flex items-center gap-1 pt-1 text-[11px] text-accent hover:underline"
                >
                  <Search className="h-3 w-3" /> Heuristic troubleshooting is active
                </Link>
              </div>
            </Card>

            <Card>
              <CardHeader title="Application" subtitle="Runtime information" />
              <div className="space-y-2.5 px-5 py-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Name</span>
                  <span className="text-slate-300">{settings.app.name}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Version</span>
                  <span className="font-mono text-slate-300">{settings.app.version}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Scheduler tick</span>
                  <span className="font-mono text-slate-300">{settings.app.poll_tick_seconds}s</span>
                </div>
                <div className="mt-2 flex items-start gap-1.5 rounded-md border border-line/70 bg-panel2/60 px-2.5 py-2 text-[11px] leading-relaxed text-slate-500">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                  Metrics and logs are retained for 7 days. Resolved alerts and incidents are pruned after 30 days.
                </div>
              </div>
            </Card>

            <Card>
              <CardHeader
                title={
                  <span className="flex items-center gap-2">
                    <UserCircle2 className="h-4 w-4 text-slate-400" /> Signed in
                  </span>
                }
              />
              <div className="space-y-2.5 px-5 py-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Name</span>
                  <span className="text-slate-300">{meQuery.data?.full_name ?? "—"}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Username</span>
                  <span className="font-mono text-slate-300">{meQuery.data?.username ?? "—"}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Role</span>
                  <Badge tone="accent">{meQuery.data?.role ?? "—"}</Badge>
                </div>
                <div className="flex items-start gap-1.5 pt-1 text-[11px] leading-relaxed text-slate-500">
                  <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                  Router credentials are encrypted at rest and never returned by the API.
                </div>
              </div>
            </Card>

            <Card className="p-4">
              <p className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <MemoryStick className="h-4 w-4 text-slate-400" /> Recommended defaults
              </p>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                For production MikroTik fleets, keep CPU warning at 85% / critical at 95% and memory critical below 97%
                to leave headroom for control-plane stability.
              </p>
            </Card>
          </div>
          ) : null}
        </div>
      ) : null}

      {admin ? <UserManagement /> : null}
    </div>
  );
}
