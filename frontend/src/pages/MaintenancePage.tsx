import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Plus, ShieldCheck, Trash2 } from "lucide-react";
import {
  api,
  ApiError,
  isAdmin,
  type Device,
  type MaintenanceWindow,
  type Site,
} from "../lib/api";
import { formatDateTime } from "../lib/format";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorMessage,
  Field,
  InfoMessage,
  Input,
  LoadingBlock,
  Modal,
  PageHeader,
  Select,
  Textarea,
  type Tone,
} from "../components/ui";

const stateTone: Record<MaintenanceWindow["state"], Tone> = {
  active: "warning",
  scheduled: "accent",
  ended: "muted",
};

function toLocalInput(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function initialForm() {
  const start = new Date();
  const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
  return {
    name: "",
    reason: "",
    scope: "device" as MaintenanceWindow["scope"],
    device_id: "",
    site_id: "",
    starts_at: toLocalInput(start),
    ends_at: toLocalInput(end),
  };
}

const scopeLabel: Record<MaintenanceWindow["scope"], string> = {
  device: "Device",
  site: "Whole site",
  all: "Entire fleet",
};

export default function MaintenancePage() {
  const queryClient = useQueryClient();
  const canEdit = isAdmin();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(initialForm);
  const [error, setError] = useState<string | null>(null);

  const windowsQuery = useQuery({ queryKey: ["maintenance"], queryFn: api.maintenance.list, refetchInterval: 30000 });
  const devicesQuery = useQuery({ queryKey: ["devices"], queryFn: () => api.devices.list() });
  const sitesQuery = useQuery({ queryKey: ["sites"], queryFn: api.sites.list });

  const createMutation = useMutation({
    mutationFn: () =>
      api.maintenance.create({
        name: form.name,
        reason: form.reason,
        scope: form.scope,
        device_id: form.scope === "device" ? Number(form.device_id) : null,
        site_id: form.scope === "site" ? Number(form.site_id) : null,
        starts_at: new Date(form.starts_at).toISOString(),
        ends_at: new Date(form.ends_at).toISOString(),
      }),
    onSuccess: () => {
      setOpen(false);
      setForm(initialForm());
      setError(null);
      queryClient.invalidateQueries({ queryKey: ["maintenance"] });
      queryClient.invalidateQueries({ queryKey: ["alert-notifier"] });
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Could not create window"),
  });

  const endMutation = useMutation({
    mutationFn: (id: number) => api.maintenance.endNow(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["maintenance"] });
      queryClient.invalidateQueries({ queryKey: ["alert-notifier"] });
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Could not end window"),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.maintenance.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["maintenance"] });
      queryClient.invalidateQueries({ queryKey: ["alert-notifier"] });
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Could not delete window"),
  });

  const windows = windowsQuery.data ?? [];
  const devices: Device[] = devicesQuery.data ?? [];
  const sites: Site[] = sitesQuery.data ?? [];
  const active = windows.filter((window) => window.state === "active");
  const upcoming = windows.filter((window) => window.state === "scheduled");
  const past = windows.filter((window) => window.state === "ended");

  const submit = () => {
    setError(null);
    if (!form.name.trim()) {
      setError("Give the window a name.");
      return;
    }
    if (form.scope === "device" && !form.device_id) {
      setError("Select the device this window covers.");
      return;
    }
    if (form.scope === "site" && !form.site_id) {
      setError("Select the site this window covers.");
      return;
    }
    if (new Date(form.ends_at) <= new Date(form.starts_at)) {
      setError("End time must be after the start time.");
      return;
    }
    createMutation.mutate();
  };

  const labelFor = (window: MaintenanceWindow) =>
    window.scope === "all"
      ? "Entire fleet"
      : window.scope === "site"
        ? window.site_name ?? `Site ${window.site_id ?? "—"}`
        : window.device_name ?? `Device ${window.device_id ?? "—"}`;

  const renderWindow = (entry: MaintenanceWindow) => (
    <div key={entry.id} className="flex flex-wrap items-start gap-3 border-b border-line/50 px-5 py-3.5 last:border-0">
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-panel2 text-slate-400">
        <CalendarClock className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold text-slate-100">{entry.name}</p>
          <Badge tone={stateTone[entry.state]} dot>
            {entry.state}
          </Badge>
          <span className="text-[11px] text-slate-500">{scopeLabel[entry.scope]}</span>
        </div>
        <p className="mt-0.5 text-xs text-slate-400">{labelFor(entry)}</p>
        {entry.reason ? <p className="mt-1 text-[11px] leading-relaxed text-slate-500">{entry.reason}</p> : null}
        <p className="mt-1 text-[11px] text-slate-500">
          {formatDateTime(entry.starts_at)} → {formatDateTime(entry.ends_at)}
          {entry.created_by ? <span className="text-slate-600"> · by {entry.created_by}</span> : null}
        </p>
      </div>
      <div className="flex items-center gap-1.5">
        {canEdit && entry.state !== "ended" ? (
          <Button
            size="sm"
            variant="ghost"
            loading={endMutation.isPending && endMutation.variables === entry.id}
            onClick={() => endMutation.mutate(entry.id)}
          >
            End now
          </Button>
        ) : null}
        {canEdit ? (
        <Button
          size="sm"
          variant="ghost"
          loading={deleteMutation.isPending && deleteMutation.variables === entry.id}
          onClick={() => {
            if (
              entry.state === "active" &&
              !globalThis.confirm("Delete this active window? Alerts will resume immediately.")
            ) {
              return;
            }
            deleteMutation.mutate(entry.id);
          }}
          aria-label={`Delete ${entry.name}`}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
        ) : null}
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations"
        title="Maintenance windows"
        description="Silence alert delivery and incident creation for a device, site or the whole fleet while planned work is in progress. Suppressed alerts are still recorded in the alert feed."
        actions={
          canEdit ? (
            <Button onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4" /> New window
            </Button>
          ) : undefined
        }
      />

      {windowsQuery.isError ? <ErrorMessage message="Could not load maintenance windows." /> : null}
      {windowsQuery.isLoading ? <LoadingBlock label="Loading maintenance windows…" /> : null}

      {active.length ? (
        <InfoMessage
          message={
            <span className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-amber-300" />
              {active.length} window(s) suppressing alerts now: {active.map(labelFor).join(", ")}
            </span>
          }
        />
      ) : null}
      {error ? <ErrorMessage message={error} /> : null}

      {!windowsQuery.isLoading && !windows.length ? (
        <Card>
          <EmptyState
            icon={CalendarClock}
            title="No maintenance windows"
            description="Create a window before firmware upgrades, fiber splicing or any planned outage so alerts stay quiet until the work is done."
          />
        </Card>
      ) : null}

      {[
        { title: "Active now", rows: active },
        { title: "Scheduled", rows: upcoming },
        { title: "Past", rows: past },
      ].map((group) =>
        group.rows.length ? (
          <Card key={group.title} className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-5 py-3">
              <p className="text-sm font-semibold text-slate-200">{group.title}</p>
              <span className="text-[11px] text-slate-500">{group.rows.length}</span>
            </div>
            {group.rows.map(renderWindow)}
          </Card>
        ) : null
      )}

      <Modal
        open={open}
        onClose={() => {
          setOpen(false);
          setError(null);
        }}
        title="New maintenance window"
        description="Alerts raised during the window are stored with status suppressed instead of notifying anyone. When the window ends, still-active conditions open as normal alerts."
      >
        <div className="space-y-3">
          <Field label="Name">
            <Input
              placeholder="Core firmware upgrade"
              value={form.name}
              onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Scope">
              <Select
                value={form.scope}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    scope: event.target.value as MaintenanceWindow["scope"],
                  }))
                }
              >
                <option value="device">Device</option>
                <option value="site">Whole site</option>
                <option value="all">Entire fleet</option>
              </Select>
            </Field>
            {form.scope === "device" ? (
              <Field label="Device">
                <Select
                  value={form.device_id}
                  onChange={(event) => setForm((current) => ({ ...current, device_id: event.target.value }))}
                >
                  <option value="">Select a device…</option>
                  {devices.map((device) => (
                    <option key={device.id} value={device.id}>
                      {device.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {form.scope === "site" ? (
              <Field label="Site">
                <Select
                  value={form.site_id}
                  onChange={(event) => setForm((current) => ({ ...current, site_id: event.target.value }))}
                >
                  <option value="">Select a site…</option>
                  {sites.map((site) => (
                    <option key={site.id} value={site.id}>
                      {site.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Starts" hint="In your local time.">
              <Input
                type="datetime-local"
                value={form.starts_at}
                onChange={(event) => setForm((current) => ({ ...current, starts_at: event.target.value }))}
              />
            </Field>
            <Field label="Ends">
              <Input
                type="datetime-local"
                value={form.ends_at}
                onChange={(event) => setForm((current) => ({ ...current, ends_at: event.target.value }))}
              />
            </Field>
          </div>
          <Field label="Reason" hint="Visible to everyone in the maintenance list.">
            <Textarea
              rows={2}
              placeholder="Planned fiber splice with upstream carrier."
              value={form.reason}
              onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))}
            />
          </Field>
          {error ? <ErrorMessage message={error} /> : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submit} loading={createMutation.isPending}>
              Create window
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
