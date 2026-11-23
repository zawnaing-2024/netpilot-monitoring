import { useEffect, useMemo, useState } from "react";
import { Send, ShieldCheck } from "lucide-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, ApiError, type Device, type Proposal } from "../lib/api";
import { formatAddress } from "../lib/format";
import { Button, ErrorMessage, Field, Input, InfoMessage, Modal, Select } from "./ui";

export default function ChangeFormModal({
  open,
  onClose,
  devices,
  fixedDeviceId,
  initialAction,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  devices: Device[];
  fixedDeviceId?: number;
  initialAction?: string;
  onCreated?: (proposal: Proposal) => void;
}) {
  const actionsQuery = useQuery({ queryKey: ["action-types"], queryFn: api.automation.actions, staleTime: Infinity });
  const [deviceId, setDeviceId] = useState<string>(fixedDeviceId ? String(fixedDeviceId) : "");
  const [actionType, setActionType] = useState("");
  const [params, setParams] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const actions = actionsQuery.data ?? [];
  const selected = useMemo(() => actions.find((action) => action.type === actionType), [actions, actionType]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setDeviceId(fixedDeviceId ? String(fixedDeviceId) : devices[0] ? String(devices[0].id) : "");
    setActionType(
      initialAction && actions.some((action) => action.type === initialAction)
        ? initialAction
        : actions[0]?.type ?? ""
    );
    setParams({});
  }, [open, fixedDeviceId, devices, actions, initialAction]);

  useEffect(() => {
    if (!selected) {
      setParams({});
      return;
    }
    const initial: Record<string, string> = {};
    for (const param of selected.params) {
      if (param.type === "boolean") initial[param.name] = String(param.default ?? false);
      else if (param.default !== undefined) initial[param.name] = String(param.default);
      else initial[param.name] = "";
    }
    setParams(initial);
  }, [selected]);

  const mutation = useMutation({
    mutationFn: () => {
      const payload: Record<string, unknown> = {};
      for (const param of selected?.params ?? []) {
        const value = params[param.name] ?? "";
        if (param.type === "boolean") payload[param.name] = value === "true";
        else if (param.type === "list") payload[param.name] = value.split(",").map((part) => part.trim()).filter(Boolean);
        else payload[param.name] = value.trim();
      }
      return api.automation.create({
        device_id: Number(deviceId),
        action_type: actionType,
        params: payload,
      });
    },
    onSuccess: (proposal) => {
      onCreated?.(proposal);
      onClose();
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Could not create proposal"),
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Propose a configuration change"
      description="The change is queued for approval and will not run against the router until it is approved and applied."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => mutation.mutate()}
            loading={mutation.isPending}
            disabled={!deviceId || !actionType}
          >
            <Send className="h-4 w-4" />
            Submit for approval
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error ? <ErrorMessage message={error} /> : null}
        <InfoMessage
          message={
            <span>
              <ShieldCheck className="mr-1 inline h-3.5 w-3.5" />
              Approved workflow: request → review → apply. NetPilot only executes the exact command shown in the
              proposal.
            </span>
          }
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Target device">
            <Select value={deviceId} onChange={(event) => setDeviceId(event.target.value)} disabled={!!fixedDeviceId}>
              {devices.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name} ({formatAddress(device.host, device.port, device.protocol)})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Change type">
            <Select value={actionType} onChange={(event) => setActionType(event.target.value)}>
              {actions.map((action) => (
                <option key={action.type} value={action.type}>
                  {action.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {selected ? (
          <div className="rounded-md border border-line/70 bg-panel2/40 p-4">
            <p className="text-xs leading-relaxed text-slate-400">{selected.description}</p>
            <p className="mt-1 text-[11px] uppercase tracking-wide text-slate-600">Risk level: {selected.risk}</p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {selected.params.map((param) => (
                <Field key={param.name} label={param.label}>
                  {param.type === "boolean" ? (
                    <Select
                      value={params[param.name] ?? "false"}
                      onChange={(event) => setParams((current) => ({ ...current, [param.name]: event.target.value }))}
                    >
                      <option value="true">Yes</option>
                      <option value="false">No</option>
                    </Select>
                  ) : (
                    <Input
                      value={params[param.name] ?? ""}
                      placeholder={param.placeholder}
                      onChange={(event) => setParams((current) => ({ ...current, [param.name]: event.target.value }))}
                    />
                  )}
                </Field>
              ))}
            </div>
          </div>
        ) : null}

        {actionsQuery.isError ? <ErrorMessage message="Could not load the action catalog." /> : null}
      </div>
    </Modal>
  );
}
