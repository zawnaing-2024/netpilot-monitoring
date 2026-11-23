import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Eye, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { api, ApiError, isAdmin, type ConfigBackup, type ConfigBackupDetail, type Device } from "../lib/api";
import { formatAgo, formatBytes, formatDateTime } from "../lib/format";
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
  Toggle,
} from "../components/ui";

function errorText(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.detail : err instanceof Error ? err.message : fallback;
}

export function DeviceBackupsPanel({ device }: { device: Device }) {
  const queryClient = useQueryClient();
  const canEdit = isAdmin();
  const [enabled, setEnabled] = useState(device.backup_enabled ?? false);
  const [hours, setHours] = useState(String(device.backup_interval_hours ?? 24));
  const [viewing, setViewing] = useState<ConfigBackupDetail | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setEnabled(device.backup_enabled ?? false);
    setHours(String(device.backup_interval_hours ?? 24));
  }, [device.backup_enabled, device.backup_interval_hours]);

  const backupsQuery = useQuery({
    queryKey: ["config-backups", device.id],
    queryFn: () => api.devices.configBackups(device.id),
  });

  const backupMutation = useMutation({
    mutationFn: () => api.devices.createConfigBackup(device.id),
    onSuccess: () => {
      setActionError(null);
      queryClient.invalidateQueries({ queryKey: ["config-backups", device.id] });
      queryClient.invalidateQueries({ queryKey: ["device", device.id] });
      queryClient.invalidateQueries({ queryKey: ["devices"] });
    },
    onError: (err) => setActionError(errorText(err, "Backup failed")),
  });

  const scheduleMutation = useMutation({
    mutationFn: () =>
      api.devices.updateBackupSchedule(device.id, {
        enabled,
        interval_hours: Math.min(Math.max(Math.round(Number(hours) || 24), 1), 720),
      }),
    onSuccess: () => {
      setActionError(null);
      queryClient.invalidateQueries({ queryKey: ["device", device.id] });
      queryClient.invalidateQueries({ queryKey: ["devices"] });
    },
    onError: (err) => setActionError(errorText(err, "Could not save the schedule")),
  });

  const deleteMutation = useMutation({
    mutationFn: (backupId: number) => api.devices.removeConfigBackup(device.id, backupId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["config-backups", device.id] }),
    onError: (err) => setActionError(errorText(err, "Could not delete the backup")),
  });

  async function openBackup(backup: ConfigBackup) {
    try {
      const detail = await api.devices.configBackup(device.id, backup.id);
      setViewing(detail);
    } catch (err) {
      setActionError(errorText(err, "Could not load the backup"));
    }
  }

  async function downloadBackup(backup: ConfigBackup) {
    try {
      const detail = await api.devices.configBackup(device.id, backup.id);
      const blob = new Blob([detail.config], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = detail.filename || `${device.name}-${detail.id}.rsc`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setActionError(errorText(err, "Could not download the backup"));
    }
  }

  const backups = backupsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Configuration backups"
          subtitle="RouterOS /export captured over REST and stored in NetPilot. Passwords and keys are omitted."
          actions={
            canEdit ? (
              <Button
                size="sm"
                loading={backupMutation.isPending}
                onClick={() => backupMutation.mutate()}
              >
                <RefreshCw className="h-3.5 w-3.5" /> Back up now
              </Button>
            ) : null
          }
        />
        {actionError ? (
          <div className="px-5 pt-4">
            <ErrorMessage message={actionError} />
          </div>
        ) : null}

        {canEdit ? (
        <div className="border-b border-line px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-3">
              <Toggle
                checked={enabled}
                onChange={setEnabled}
                label="Scheduled backups"
                description="Runs automatically while NetPilot is up. Needs RouterOS 7.13+ and the REST API."
              />
              <div className="flex items-end gap-3">
                <Field label="Interval (hours)" hint="1–720 hours. 24 = daily, 168 = weekly.">
                  <Input
                    type="number"
                    min={1}
                    max={720}
                    value={hours}
                    onChange={(event) => setHours(event.target.value)}
                    className="w-28"
                  />
                </Field>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={scheduleMutation.isPending}
                  onClick={() => scheduleMutation.mutate()}
                  className="mb-5"
                >
                  Save schedule
                </Button>
              </div>
            </div>
            <div className="space-y-1 text-right text-xs text-slate-500">
              <div>
                Last attempt:{" "}
                <span className="text-slate-300">
                  {device.last_backup_at ? formatAgo(device.last_backup_at) : "never"}
                </span>
              </div>
              <div>
                Status:{" "}
                {device.last_backup_status === "ok" ? (
                  <Badge tone="success">ok</Badge>
                ) : device.last_backup_status === "error" ? (
                  <Badge tone="danger">error</Badge>
                ) : (
                  <Badge tone="muted">not run</Badge>
                )}
              </div>
            </div>
          </div>
          {device.last_backup_error ? (
            <div className="mt-3">
              <InfoMessage
                message={device.last_backup_error}
                className="border-amber-500/25 bg-amber-500/[0.06] text-amber-200"
              />
            </div>
          ) : null}
        </div>
        ) : null}

        {backupsQuery.isLoading ? (
          <p className="px-5 py-8 text-center text-xs text-slate-500">Loading backups…</p>
        ) : backupsQuery.isError ? (
          <div className="px-5 py-4">
            <ErrorMessage
              message={errorText(backupsQuery.error, "Unable to load configuration backups")}
            />
          </div>
        ) : backups.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 py-10 text-center">
            <ShieldCheck className="h-6 w-6 text-slate-600" />
            <p className="text-sm text-slate-300">No configuration backups yet</p>
            <p className="max-w-md text-xs text-slate-500">
              Use “Back up now” or enable the schedule. Exports come from{" "}
              <code className="text-slate-400">/export</code> over the RouterOS REST API, so
              RouterOS 7.13 or newer is required.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base min-w-[720px]">
              <thead>
                <tr>
                  <th>Created</th>
                  <th>Trigger</th>
                  <th>Size</th>
                  <th>SHA-256</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((backup) => (
                  <tr key={backup.id}>
                    <td className="whitespace-nowrap text-slate-300">
                      {formatDateTime(backup.created_at)}
                      <span className="ml-2 text-[11px] text-slate-600">
                        {formatAgo(backup.created_at)}
                      </span>
                    </td>
                    <td>
                      <Badge tone={backup.trigger === "scheduled" ? "info" : "muted"}>
                        {backup.trigger}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap text-slate-300">
                      {formatBytes(backup.size_bytes)}
                    </td>
                    <td className="font-mono text-[11px] text-slate-500">
                      {backup.sha256.slice(0, 12)}…
                    </td>
                    <td>
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="sm" title="View" onClick={() => openBackup(backup)}>
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          title="Download .rsc"
                          onClick={() => downloadBackup(backup)}
                        >
                          <Download className="h-3.5 w-3.5" />
                        </Button>
                        {canEdit ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            title="Delete"
                            loading={deleteMutation.isPending && deleteMutation.variables === backup.id}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Delete the backup from ${formatDateTime(backup.created_at)}? This only removes the stored copy in NetPilot.`
                                )
                              ) {
                                deleteMutation.mutate(backup.id);
                              }
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={viewing !== null}
        onClose={() => setViewing(null)}
        title={viewing?.filename ?? "Configuration backup"}
        description={viewing ? `${formatBytes(viewing.size_bytes)} · ${formatDateTime(viewing.created_at)}` : undefined}
        wide
      >
        <pre className="max-h-[60vh] overflow-auto whitespace-pre rounded-md border border-line bg-black/40 p-4 font-mono text-[11px] leading-5 text-slate-300">
          {viewing?.config}
        </pre>
      </Modal>
    </div>
  );
}
