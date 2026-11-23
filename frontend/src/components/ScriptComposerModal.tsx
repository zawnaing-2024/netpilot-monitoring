import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { FileCode2, ShieldCheck, Sparkles } from "lucide-react";
import { api, ApiError, type AutomationTemplate, type Device, type Proposal } from "../lib/api";
import { formatAddress } from "../lib/format";
import { routerAddresses, type SubnetInfo } from "../lib/subnets";
import {
  Button,
  ErrorMessage,
  Field,
  InfoMessage,
  Input,
  Modal,
  Select,
  SuccessMessage,
  Textarea,
} from "./ui";

const PLACEHOLDER_RE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]{0,31})\s*\}\}/g;

const ACTION_OPTIONS = [
  "accept",
  "drop",
  "reject",
  "jump",
  "return",
  "masquerade",
  "src-nat",
  "dst-nat",
  "netmap",
];
const CHAIN_OPTIONS = ["input", "forward", "output", "srcnat", "dstnat"];
const PROTOCOL_OPTIONS = ["tcp", "udp", "icmp"];
const ROLE_OPTIONS = ["ebgp", "ibgp"];
const DEVICE_DERIVED_KINDS = new Set(["interface", "network", "gateway", "prefix", "router_id", "dns"]);

type VariableKind =
  | "interface"
  | "network"
  | "gateway"
  | "prefix"
  | "chain"
  | "router_id"
  | "dns"
  | "action"
  | "protocol"
  | "role"
  | "text";

function variableKind(name: string): VariableKind {
  const lower = name.toLowerCase();
  if (lower === "chain") return "chain";
  if (lower.includes("interface")) return "interface";
  if (lower.includes("network") || lower.includes("subnet")) return "network";
  if (lower === "gateway" || lower.endsWith("_gateway")) return "gateway";
  if (lower === "prefix" || lower.endsWith("_prefix")) return "prefix";
  if (lower === "router_id" || lower === "routerid") return "router_id";
  if (lower.startsWith("dns")) return "dns";
  if (lower === "action") return "action";
  if (lower === "protocol") return "protocol";
  if (lower === "local_role" || lower === "role" || lower.endsWith("_role")) return "role";
  return "text";
}

function renderLocal(body: string, values: Record<string, string>) {
  return body.replace(PLACEHOLDER_RE, (match, name: string) => {
    const value = (values[name] ?? "").trim();
    return value || match;
  });
}

export default function ScriptComposerModal({
  open,
  onClose,
  devices,
  templates,
  initialTemplateId,
  onCreated,
  onPlanSaved,
}: {
  open: boolean;
  onClose: () => void;
  devices: Device[];
  templates: AutomationTemplate[];
  initialTemplateId?: number | null;
  onCreated: (proposal: Proposal) => void;
  onPlanSaved?: () => void;
}) {
  const [deviceId, setDeviceId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [variables, setVariables] = useState<Record<string, string>>({});
  const [source, setSource] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const template = useMemo(
    () => templates.find((item) => String(item.id) === templateId) ?? null,
    [templates, templateId]
  );

  const deviceQuery = useQuery({
    queryKey: ["device", deviceId ? Number(deviceId) : "none"],
    queryFn: () => api.devices.get(Number(deviceId)),
    enabled: open && !!deviceId,
  });
  const deviceDetail = deviceQuery.data;
  const interfaces = deviceDetail?.interfaces ?? [];
  const addresses = useMemo(() => routerAddresses(deviceDetail), [deviceDetail]);
  const suggestedNetworks = useMemo(
    () =>
      Array.from(
        new Set(addresses.flatMap((entry) => (entry.subnet ? [`${entry.subnet.network}/${entry.subnet.prefix}`] : [])))
      ),
    [addresses]
  );
  const suggestedHosts = useMemo(
    () => Array.from(new Set(addresses.flatMap((entry) => (entry.subnet ? [entry.subnet.ip] : [])))),
    [addresses]
  );
  const canFillFromAddress = Boolean(
    template && template.variables.some((name) => ["network", "gateway", "prefix"].includes(variableKind(name)))
  );

  const applyTemplate = (next: AutomationTemplate) => {
    const values = Object.fromEntries(next.variables.map((name) => [name, ""]));
    setTemplateId(String(next.id));
    setVariables(values);
    setSource(renderLocal(next.body, values));
  };

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    setDeviceId(devices[0] ? String(devices[0].id) : "");
    const initial = initialTemplateId ? templates.find((item) => item.id === initialTemplateId) : undefined;
    if (initial) {
      applyTemplate(initial);
    } else {
      setTemplateId("");
      setVariables({});
      setSource("");
    }
    // Background query refreshes must not reset edits while the modal is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTemplateId]);

  const chooseTemplate = (value: string) => {
    setNotice(null);
    const next = templates.find((item) => String(item.id) === value);
    if (!next) {
      setTemplateId("");
      setVariables({});
      setSource("");
      return;
    }
    applyTemplate(next);
  };

  const chooseDevice = (value: string) => {
    setNotice(null);
    setDeviceId(value);
    if (!template) return;
    const next = { ...variables };
    let changed = false;
    for (const name of template.variables) {
      if (DEVICE_DERIVED_KINDS.has(variableKind(name)) && next[name]) {
        next[name] = "";
        changed = true;
      }
    }
    if (changed) {
      setVariables(next);
      setSource(renderLocal(template.body, next));
    }
  };

  const updateVariable = (name: string, value: string) => {
    const next = { ...variables, [name]: value };
    setVariables(next);
    if (template) setSource(renderLocal(template.body, next));
  };

  const fillFromSubnet = (subnet: SubnetInfo) => {
    if (!template) return;
    const next = { ...variables };
    for (const name of template.variables) {
      const kind = variableKind(name);
      if (kind === "gateway") next[name] = subnet.ip;
      if (kind === "prefix") next[name] = String(subnet.prefix);
      if (kind === "network") {
        const followedBySlash = new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}\\s*/`).test(template.body);
        next[name] = followedBySlash ? subnet.network : `${subnet.network}/${subnet.prefix}`;
      }
    }
    setVariables(next);
    setSource(renderLocal(template.body, next));
  };

  const subnetPlanMutation = useMutation({
    mutationFn: () => {
      if (!deviceDetail) throw new Error("Select a router first");
      return api.automation.saveSubnetPlan({
        device_id: deviceDetail.id,
        name: `${deviceDetail.name} IP plan`,
      });
    },
    onSuccess: (plan) => {
      setError(null);
      const usage = plan.usage;
      const used = usage?.used ?? plan.subnets.reduce((sum, subnet) => sum + (subnet.used_count ?? 0), 0);
      const free = usage?.free ?? plan.subnets.reduce((sum, subnet) => sum + (subnet.free_count ?? subnet.usable), 0);
      const missing = [usage?.lease_data === false ? "DHCP leases" : "", usage?.arp_data === false ? "ARP entries" : ""]
        .filter(Boolean)
        .join(" and ");
      setNotice(
        usage?.collected
          ? `Saved "${plan.name}": ${plan.subnets.length} subnet${plan.subnets.length === 1 ? "" : "s"}, ${used} used and ${free} free IPs.${missing ? ` ${missing} were not available from this router.` : ""}`
          : `Saved "${plan.name}" with ${plan.subnets.length} subnet${plan.subnets.length === 1 ? "" : "s"}, but no live DHCP/ARP usage was returned. Counts only include router addresses. Open IP address plans below to review or save again to refresh.`
      );
      onPlanSaved?.();
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Could not save the IP plan"),
  });

  const mutation = useMutation({
    mutationFn: () => {
      const unresolved = source.match(PLACEHOLDER_RE);
      if (unresolved) {
        throw new ApiError(422, `Fill the template values for ${unresolved.join(", ")} or edit them out of the script.`);
      }
      return api.automation.createScript({
        device_id: Number(deviceId),
        source,
        template_id: template ? template.id : null,
      });
    },
    onSuccess: (proposal) => {
      onCreated(proposal);
      onClose();
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Could not create the proposal"),
  });

  const lineCount = source.split("\n").filter((line) => line.trim()).length;

  const renderVariableControl = (name: string): { control: ReactNode; hint?: string } => {
    const kind = variableKind(name);
    const value = variables[name] ?? "";
    const listId = `template-value-${template?.id ?? "scratch"}-${name}`;
    const common = { value, onChange: (event: { target: { value: string } }) => updateVariable(name, event.target.value) };

    if (kind === "interface") {
      if (interfaces.length) {
        const missing = value && !interfaces.some((iface) => iface.name === value);
        return {
          control: (
            <Select {...common}>
              <option value="">Select interface</option>
              {missing ? <option value={value}>{value} (not collected)</option> : null}
              {interfaces.map((iface) => (
                <option key={iface.id} value={iface.name}>
                  {iface.name} · {iface.type}
                  {iface.disabled ? " (disabled)" : iface.running ? "" : " (down)"}
                </option>
              ))}
            </Select>
          ),
          hint: `${interfaces.length} interface${interfaces.length === 1 ? "" : "s"} collected from ${deviceDetail?.name ?? "this router"}.`,
        };
      }
      return {
        control: <Input className="font-mono text-xs" placeholder="ether1" {...common} />,
        hint: deviceQuery.isLoading ? "Loading the router's interfaces…" : "No interfaces collected yet — type the name.",
      };
    }

    if (kind === "chain") {
      return {
        control: (
          <Select {...common}>
            <option value="">Select chain</option>
            {CHAIN_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </Select>
        ),
        hint: "Firewall or NAT chain.",
      };
    }

    const options =
      kind === "network"
        ? suggestedNetworks
        : kind === "gateway" || kind === "router_id" || kind === "dns"
          ? suggestedHosts
          : kind === "action"
            ? ACTION_OPTIONS
            : kind === "protocol"
              ? PROTOCOL_OPTIONS
              : kind === "role"
                ? ROLE_OPTIONS
                : [];
    const placeholder =
      kind === "network"
        ? "10.0.0.0/24"
        : kind === "gateway" || kind === "router_id" || kind === "dns"
          ? "10.0.0.1"
          : kind === "prefix"
            ? "24"
            : kind === "action"
              ? "accept"
              : kind === "protocol"
                ? "tcp"
                : kind === "role"
                  ? "ebgp"
                  : `Value for {{${name}}}`;
    const hint =
      kind === "network"
        ? "Type any network with prefix, or pick one collected from this router."
        : kind === "gateway" || kind === "router_id" || kind === "dns"
          ? "Router IP addresses are suggested; other values can be typed."
          : kind === "prefix"
            ? "Subnet prefix length, e.g. 24."
            : kind === "action"
              ? "Filter actions and NAT actions are suggested."
              : kind === "protocol"
                ? "Protocol such as tcp or udp."
                : kind === "role"
                  ? "eBGP or iBGP."
                  : undefined;

    return {
      control: (
        <>
          <Input className="font-mono text-xs" list={options.length ? listId : undefined} placeholder={placeholder} {...common} />
          {options.length ? (
            <datalist id={listId}>
              {options.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
          ) : null}
        </>
      ),
      hint,
    };
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={template ? `Use ${template.name}` : "Write a script proposal"}
      description="Write RouterOS commands or generate them from a template, review the result, then submit it for approval."
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => mutation.mutate()} loading={mutation.isPending} disabled={!deviceId || !source.trim()}>
            <ShieldCheck className="h-4 w-4" />
            Submit for approval
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error ? <ErrorMessage message={error} /> : null}
        {notice ? <SuccessMessage message={notice} /> : null}
        <InfoMessage
          message={
            <span>
              <ShieldCheck className="mr-1 inline h-3.5 w-3.5" />
              Nothing is applied here. The proposal must be approved, then applied, before NetPilot runs it as a
              temporary RouterOS script.
            </span>
          }
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Target device">
            <Select value={deviceId} onChange={(event) => chooseDevice(event.target.value)}>
              {devices.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name} ({formatAddress(device.host, device.port, device.protocol)})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Start from">
            <Select value={templateId} onChange={(event) => chooseTemplate(event.target.value)}>
              <option value="">Write commands from scratch</option>
              {templates.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {deviceId ? (
          <div className="rounded-md border border-line/70 bg-panel2/40 p-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Router interfaces and addresses
              </p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => subnetPlanMutation.mutate()}
                loading={subnetPlanMutation.isPending}
                disabled={!deviceDetail}
              >
                <FileCode2 className="h-3.5 w-3.5" /> Save IP plan
              </Button>
            </div>
            {deviceQuery.isLoading ? <p className="text-xs text-slate-500">Loading router details…</p> : null}
            {deviceQuery.isError ? <p className="text-xs text-rose-300">Could not load this router's interfaces and addresses.</p> : null}
            {deviceDetail && !addresses.length ? (
              <p className="text-xs text-slate-500">
                No static IP addresses collected yet for {deviceDetail.name}. Poll the device, then create the subnet
                template again.
              </p>
            ) : null}
            {addresses.length ? (
              <ul className="space-y-1.5">
                {addresses.map(({ address, subnet }) => (
                  <li
                    key={address.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-line/60 bg-panel px-2.5 py-1.5"
                  >
                    <span className="font-mono text-[11px] text-slate-300">
                      {address.address} <span className="font-sans text-slate-500">on {address.interface}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      {subnet ? (
                        <span className="font-mono text-[10px] text-slate-500">
                          {subnet.network}/{subnet.prefix} · {subnet.first}–{subnet.last}
                        </span>
                      ) : null}
                      {canFillFromAddress && subnet ? (
                        <Button size="sm" variant="ghost" onClick={() => fillFromSubnet(subnet)}>
                          Use
                        </Button>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="mt-2 text-[11px] text-slate-500">
              "Save IP plan" stores this router's subnet calculations, plus a read-only used/free snapshot from its
              addresses, DHCP leases and ARP table, under IP address plans.
            </p>
          </div>
        ) : null}

        {template && template.variables.length ? (
          <div className="rounded-md border border-line/70 bg-panel2/40 p-4">
            <p className="mb-3 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <Sparkles className="h-3.5 w-3.5" /> Template values
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              {template.variables.map((name) => {
                const { control, hint } = renderVariableControl(name);
                return (
                  <Field key={name} label={name} hint={hint}>
                    {control}
                  </Field>
                );
              })}
            </div>
          </div>
        ) : null}

        <Field
          label="Generated commands"
          hint={
            template
              ? "Values are substituted into the template. You can still edit the result before submitting."
              : "One RouterOS command per line. Everything shown here is stored with the proposal."
          }
        >
          <Textarea
            value={source}
            onChange={(event) => setSource(event.target.value)}
            rows={14}
            spellCheck={false}
            className="font-mono text-xs leading-relaxed"
            placeholder={"/interface set [find where name=ether2] comment=\"Uplink to ISP-B\""}
          />
        </Field>

        <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
          <FileCode2 className="h-3.5 w-3.5" /> {lineCount} command line{lineCount === 1 ? "" : "s"} ready for review.
        </p>
      </div>
    </Modal>
  );
}
