import { useEffect, useState } from "react";
import { PlugZap, Save } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { api, ApiError, type Device, type Site } from "../lib/api";
import { Button, ErrorMessage, Field, Input, Modal, Select, SuccessMessage, Textarea, Toggle } from "./ui";

type FormState = {
  name: string;
  site_id: string;
  protocol: "rest" | "api";
  host: string;
  port: string;
  username: string;
  password: string;
  verify_tls: boolean;
  enabled: boolean;
  poll_interval_seconds: string;
  notes: string;
};

const emptyForm: FormState = {
  name: "",
  site_id: "",
  protocol: "rest",
  host: "",
  port: "",
  username: "admin",
  password: "",
  verify_tls: false,
  enabled: true,
  poll_interval_seconds: "60",
  notes: "",
};

export default function DeviceFormModal({
  open,
  onClose,
  sites,
  device,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  sites: Site[];
  device?: Device | null;
  onSaved?: (device: Device) => void;
}) {
  const [form, setForm] = useState<FormState>(emptyForm);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setTestResult(null);
    if (device) {
      setForm({
        name: device.name,
        site_id: String(device.site_id),
        protocol: device.protocol,
        host: device.host,
        port: device.port ? String(device.port) : "",
        username: device.username,
        password: "",
        verify_tls: device.verify_tls,
        enabled: device.enabled,
        poll_interval_seconds: String(device.poll_interval_seconds),
        notes: device.notes,
      });
    } else {
      setForm({ ...emptyForm, site_id: sites[0] ? String(sites[0].id) : "" });
    }
  }, [open, device, sites]);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const testMutation = useMutation({
    mutationFn: () =>
      api.devices.test({
        protocol: form.protocol,
        host: form.host.trim(),
        port: form.port ? Number(form.port) : null,
        username: form.username.trim(),
        password: form.password || (device ? undefined : ""),
        verify_tls: form.verify_tls,
      }),
    onSuccess: (data) => {
      if (data.ok) {
        setTestResult({
          ok: true,
          message: `Connected to ${data.identity || "router"} · RouterOS ${data.version || "unknown"}${
            data.latency_ms ? ` · ${data.latency_ms}ms` : ""
          }`,
        });
      } else {
        setTestResult({ ok: false, message: data.error || "Connection failed" });
      }
    },
    onError: (err) => setTestResult({ ok: false, message: err instanceof Error ? err.message : "Connection failed" }),
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        site_id: Number(form.site_id),
        protocol: form.protocol,
        host: form.host.trim(),
        port: form.port ? Number(form.port) : null,
        username: form.username.trim(),
        verify_tls: form.verify_tls,
        enabled: form.enabled,
        poll_interval_seconds: Number(form.poll_interval_seconds || 60),
        notes: form.notes.trim(),
      };
      if (form.password) payload.password = form.password;
      if (!device) payload.password = form.password;
      return device ? api.devices.update(device.id, payload) : api.devices.create(payload);
    },
    onSuccess: (saved) => {
      onSaved?.(saved);
      onClose();
    },
    onError: (err) => setError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Save failed"),
  });

  const canTest = form.host.trim().length > 0 && (!device || form.password.length > 0 || true);
  const canSave =
    form.name.trim().length > 0 &&
    form.site_id.length > 0 &&
    form.host.trim().length > 0 &&
    (device || form.password.length > 0);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={device ? `Edit ${device.name}` : "Add MikroTik router"}
      description="NetPilot connects to RouterOS over the REST API (HTTPS) or the native RouterOS API (8728/8729)."
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => saveMutation.mutate()} loading={saveMutation.isPending} disabled={!canSave}>
            <Save className="h-4 w-4" />
            {device ? "Save changes" : "Add device"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error ? <ErrorMessage message={error} /> : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Device name" htmlFor="device-name">
            <Input
              id="device-name"
              placeholder="HQ Core Router"
              value={form.name}
              onChange={(event) => update("name", event.target.value)}
            />
          </Field>
          <Field label="Site" htmlFor="device-site">
            <Select id="device-site" value={form.site_id} onChange={(event) => update("site_id", event.target.value)}>
              <option value="">Select a site…</option>
              {sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {sites.length === 0 ? (
          <p className="text-xs text-amber-300">Create a site first — every device belongs to a site.</p>
        ) : null}

        <div className="rounded-md border border-line/70 bg-panel2/40 p-4">
          <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">Connection</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Protocol"
              hint={
                form.protocol === "rest"
                  ? "REST uses HTTPS (typically port 443). Enable www-ssl and the rest-api policy on RouterOS."
                  : "Native API over TCP 8728, or 8729 with TLS. Enable the api / api-ssl service."
              }
            >
              <Select
                value={form.protocol}
                onChange={(event) => update("protocol", event.target.value as "rest" | "api")}
              >
                <option value="rest">RouterOS REST API</option>
                <option value="api">RouterOS API (binary)</option>
              </Select>
            </Field>
            <Field label="Host / address" hint="IP address or hostname reachable from the NetPilot server.">
              <Input
                placeholder="192.168.88.1"
                value={form.host}
                onChange={(event) => update("host", event.target.value)}
              />
            </Field>
            <Field label="Port" hint={form.protocol === "rest" ? "Default 443" : "Default 8728 (8729 = TLS)"}>
              <Input
                type="number"
                placeholder={form.protocol === "rest" ? "443" : "8728"}
                value={form.port}
                onChange={(event) => update("port", event.target.value)}
              />
            </Field>
            <Field label="RouterOS user">
              <Input value={form.username} onChange={(event) => update("username", event.target.value)} autoComplete="off" />
            </Field>
            <Field
              label="Password"
              hint={device ? "Leave blank to keep the stored password." : "Stored encrypted at rest."}
              className="sm:col-span-2"
            >
              <Input
                type="password"
                placeholder={device ? "•••••••• (unchanged)" : "RouterOS password"}
                value={form.password}
                onChange={(event) => update("password", event.target.value)}
                autoComplete="new-password"
              />
            </Field>
          </div>

          <div className="mt-4 space-y-2">
            <Toggle
              checked={form.verify_tls}
              onChange={(value) => update("verify_tls", value)}
              label="Verify TLS certificate"
              description="Disable for self-signed certificates commonly used on RouterOS."
            />
            <Toggle
              checked={form.enabled}
              onChange={(value) => update("enabled", value)}
              label="Polling enabled"
              description="Collect telemetry on the schedule below."
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Poll interval (seconds)" hint="Minimum 15 seconds.">
            <Input
              type="number"
              min={15}
              max={3600}
              value={form.poll_interval_seconds}
              onChange={(event) => update("poll_interval_seconds", event.target.value)}
            />
          </Field>
          <Field label="Notes">
            <Input
              placeholder="Rack B2 · ISP-A uplink"
              value={form.notes}
              onChange={(event) => update("notes", event.target.value)}
            />
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="secondary"
            onClick={() => testMutation.mutate()}
            loading={testMutation.isPending}
            disabled={!canTest}
          >
            <PlugZap className="h-4 w-4" />
            Test connection
          </Button>
          {testResult ? (
            testResult.ok ? (
              <SuccessMessage message={testResult.message} className="flex-1 py-2" />
            ) : (
              <ErrorMessage message={testResult.message} className="flex-1 py-2" />
            )
          ) : (
            <span className="text-xs text-slate-500">Test before saving to validate credentials and reachability.</span>
          )}
        </div>

        <p className="text-[11px] leading-relaxed text-slate-500">
          Credentials are encrypted at rest with the server secret. Use a dedicated RouterOS user with read access, plus
          write access only if you plan to apply approved changes from NetPilot.
        </p>
      </div>
    </Modal>
  );
}
