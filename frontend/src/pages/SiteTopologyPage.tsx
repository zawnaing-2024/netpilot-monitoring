import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Cable,
  ExternalLink,
  Network,
  Plus,
  RefreshCw,
  Router,
  TriangleAlert,
  Trash2,
} from "lucide-react";
import { api, ApiError, type SiteTopologyDiscovery, type TopologyEdge } from "../lib/api";
import { formatAgo, formatBps } from "../lib/format";
import { usePermissions } from "../lib/permissions";
import { TopologyGraph } from "../components/TopologyGraph";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorMessage,
  Field,
  Input,
  LoadingBlock,
  Modal,
  PageHeader,
  Select,
} from "../components/ui";

type LinkForm = { device_id: string; interface: string; peer_device_id: string; peer_interface: string };
const emptyForm: LinkForm = { device_id: "", interface: "", peer_device_id: "", peer_interface: "" };

const edgeTone = (status: string) => (status === "down" ? "danger" : status === "up" ? "success" : "warning");

const linkSpeed = (edge: TopologyEdge) => {
  const speeds = [edge.source_speed_bps, edge.target_speed_bps].filter((value) => value > 0);
  return speeds.length ? Math.min(...speeds) : 0;
};

const linkRates = (edge: TopologyEdge) => {
  const speed = linkSpeed(edge);
  const usePeer = !edge.shared_segment;
  const sourceKnown = edge.source_interface_known;
  const targetKnown = usePeer && edge.target_interface_known;
  const known = sourceKnown || targetKnown;
  const down = Math.max(sourceKnown ? edge.source_rx_bps : 0, targetKnown ? edge.target_tx_bps : 0);
  const up = Math.max(sourceKnown ? edge.source_tx_bps : 0, targetKnown ? edge.target_rx_bps : 0);
  const pct = (value: number) => (speed > 0 ? (value / speed) * 100 : null);
  return { speed, down, up, known, downPct: pct(down), upPct: pct(up) };
};

const utilTone = (util: number) =>
  util >= 90 ? "text-rose-300" : util >= 70 ? "text-amber-300" : "text-emerald-300";

export default function SiteTopologyPage() {
  const params = useParams();
  const siteId = Number(params.id);
  const queryClient = useQueryClient();
  const { permissions } = usePermissions();
  const canManage = permissions.devices_manage;

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<LinkForm>(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TopologyEdge | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [discovery, setDiscovery] = useState<SiteTopologyDiscovery["discovery"] | null>(null);

  const topologyQuery = useQuery({
    queryKey: ["site-topology", siteId],
    queryFn: () => api.sites.topology(siteId),
    refetchInterval: 30000,
    enabled: Number.isFinite(siteId),
  });

  const localDetail = useQuery({
    queryKey: ["device", form.device_id],
    queryFn: () => api.devices.get(Number(form.device_id)),
    enabled: formOpen && !!form.device_id,
  });
  const peerDetail = useQuery({
    queryKey: ["device", form.peer_device_id],
    queryFn: () => api.devices.get(Number(form.peer_device_id)),
    enabled: formOpen && !!form.peer_device_id,
  });

  const discoverMutation = useMutation({
    mutationFn: () => api.sites.discoverTopology(siteId),
    onSuccess: (data) => {
      queryClient.setQueryData(["site-topology", siteId], data);
      setDiscovery(data.discovery);
      setActionError(null);
    },
    onError: (err) =>
      setActionError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Discovery failed"),
  });

  const addMutation = useMutation({
    mutationFn: () =>
      api.sites.addTopologyLink(siteId, {
        device_id: Number(form.device_id),
        interface: form.interface.trim(),
        peer_device_id: Number(form.peer_device_id),
        peer_interface: form.peer_interface.trim(),
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(["site-topology", siteId], data);
      setFormOpen(false);
      setForm(emptyForm);
      setFormError(null);
      setActionError(null);
    },
    onError: (err) =>
      setFormError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Unable to save link"),
  });

  const removeMutation = useMutation({
    mutationFn: (linkId: number) => api.sites.removeTopologyLink(siteId, linkId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["site-topology", siteId] });
      setDeleteTarget(null);
      setActionError(null);
    },
    onError: (err) =>
      setActionError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Delete failed"),
  });

  const topology = topologyQuery.data;
  const routers = (topology?.nodes ?? []).filter((node) => node.kind === "router" && node.device_id);
  const nodeNames = new Map((topology?.nodes ?? []).map((node) => [node.id, node.name]));
  const nodeKinds = new Map((topology?.nodes ?? []).map((node) => [node.id, node.kind]));

  const openForm = () => {
    const first = routers[0];
    const second = routers[1];
    setForm({
      device_id: first?.device_id ? String(first.device_id) : "",
      interface: "",
      peer_device_id: second?.device_id ? String(second.device_id) : "",
      peer_interface: "",
    });
    setFormError(null);
    setFormOpen(true);
  };

  const deleteLinkId = deleteTarget ? Number(deleteTarget.id.replace("manual-", "")) : null;

  return (
    <div className="space-y-6">
      <Link to="/sites" className="inline-flex items-center gap-1.5 text-xs text-slate-500 transition hover:text-accent">
        <ArrowLeft className="h-3.5 w-3.5" /> Back to sites
      </Link>

      <PageHeader
        eyebrow="Site topology"
        title={topology?.site.name ?? "Site topology"}
        description={
          topology?.site.location
            ? `${topology.site.location} — router links discovered from MNDP, CDP and LLDP neighbours.`
            : "Router links discovered from MNDP, CDP and LLDP neighbours, with manual overrides."
        }
        actions={
          <>
            {topologyQuery.isFetching && !discoverMutation.isPending ? (
              <RefreshCw className="h-4 w-4 animate-spin text-slate-500" />
            ) : null}
            <Button
              onClick={() => discoverMutation.mutate()}
              loading={discoverMutation.isPending}
              disabled={!canManage}
              title={canManage ? "Read neighbours from every router at this site" : "Device management access required"}
            >
              <RefreshCw className="h-4 w-4" /> Discover now
            </Button>
            {canManage ? (
              <Button variant="primary" onClick={openForm} disabled={routers.length < 2}>
                <Plus className="h-4 w-4" /> Manual link
              </Button>
            ) : null}
          </>
        }
      />

      {actionError ? <ErrorMessage message={actionError} /> : null}
      {topologyQuery.isError ? (
        <ErrorMessage
          message={topologyQuery.error instanceof Error ? topologyQuery.error.message : "Unable to load topology"}
        />
      ) : null}
      {topologyQuery.isLoading ? <LoadingBlock label="Loading topology…" /> : null}

      {topology ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {[
              { label: "Routers", value: topology.counts.routers, icon: Router, danger: false, small: false },
              {
                label: "Neighbours",
                value: topology.counts.external,
                icon: ExternalLink,
                danger: false,
                small: false,
              },
              { label: "Links", value: topology.counts.links, icon: Cable, danger: false, small: false },
              {
                label: "Down links",
                value: topology.counts.down,
                icon: TriangleAlert,
                danger: topology.counts.down > 0,
                small: false,
              },
              {
                label: "Last discovered",
                value: formatAgo(topology.discovered_at),
                icon: Network,
                danger: false,
                small: true,
              },
            ].map((item) => (
              <Card key={item.label} className="flex items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-slate-600">{item.label}</p>
                  <p
                    className={`mt-0.5 font-mono ${item.small ? "text-sm" : "text-lg"} ${
                      item.danger ? "text-rose-300" : "text-slate-200"
                    }`}
                  >
                    {item.value}
                  </p>
                </div>
                <item.icon className={`h-4 w-4 ${item.danger ? "text-rose-300" : "text-slate-500"}`} />
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader
              title="Network topology"
              subtitle={
                topology.counts.routers < 2
                  ? "Add more routers to this site to see links between them."
                  : "Click a router to open its dashboard. Labels show ports, speed and ↓ downlink / ↑ uplink utilization. Dotted links are shared L2 segments (MNDP/CDP only, no LLDP) where peer counters are ignored."
              }
              actions={
                <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-0.5 w-5 bg-emerald-500" /> Discovered
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-0.5 w-5 border-t-2 border-dashed border-accent" /> Manual
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-0.5 w-5 border-t-2 border-dotted border-slate-400" /> Shared segment
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-0.5 w-5 bg-rose-500" /> Down
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-0.5 w-5 bg-amber-500" /> Unknown
                  </span>
                </div>
              }
            />
            {topology.edges.length === 0 ? (
              <div className="border-b border-line bg-panel2/50 px-5 py-3 text-xs text-slate-500">
                No router links yet. Enable neighbour discovery (MNDP, CDP or LLDP) on the routers, run{" "}
                <span className="font-medium text-slate-300">Discover now</span>
                {canManage ? ", or add a manual link" : ""}. Remote neighbours appear as dashed boxes.
              </div>
            ) : null}
            <TopologyGraph nodes={topology.nodes} edges={topology.edges} />
          </Card>

          {discovery ? (
            <Card>
              <CardHeader
                title="Last discovery"
                subtitle={`Scanned ${formatAgo(discovery.scanned_at)} — neighbour tables are read-only and refreshed automatically every 20 minutes.`}
                actions={
                  <Button size="sm" variant="ghost" onClick={() => setDiscovery(null)}>
                    Hide
                  </Button>
                }
              />
              <div className="divide-y divide-line/70">
                {discovery.devices.length === 0 ? (
                  <p className="px-5 py-4 text-xs text-slate-500">No enabled routers were scanned.</p>
                ) : (
                  discovery.devices.map((device) => (
                    <div key={device.device_id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                      <p className="text-xs font-medium text-slate-200">{device.name}</p>
                      {device.ok ? (
                        <p className="text-[11px] text-slate-500">{device.neighbors} neighbour(s) recorded</p>
                      ) : (
                        <p className="max-w-xl text-[11px] text-rose-300">{device.error || "Discovery failed"}</p>
                      )}
                    </div>
                  ))
                )}
              </div>
            </Card>
          ) : null}

          <Card>
            <CardHeader
              title="Links"
              subtitle="Manual links override discovered links between the same two routers. Downlink is traffic received on the left router's port; uplink is traffic sent from it. Shared-segment links only use the left router's counters."
            />
            <div className="overflow-x-auto">
              <table className="table-base">
                <thead>
                  <tr>
                    <th>Link</th>
                    <th>Interfaces</th>
                    <th>Speed</th>
                    <th>↓ Downlink</th>
                    <th>↑ Uplink</th>
                    <th>Mode</th>
                    <th>Status</th>
                    <th>Last seen</th>
                    {canManage ? <th className="text-right">Actions</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {topology.edges.length === 0 ? (
                    <tr>
                      <td colSpan={canManage ? 9 : 8} className="px-4 py-6 text-center text-xs text-slate-500">
                        No links recorded for this site.
                      </td>
                    </tr>
                  ) : (
                    topology.edges.map((edge) => {
                      const rates = linkRates(edge);
                      const missingPort =
                        (!edge.source_interface_known && !!edge.source_interface) ||
                        (nodeKinds.get(edge.target) === "router" &&
                          !edge.target_interface_known &&
                          !!edge.target_interface);
                      const cell = (value: number, pct: number | null) =>
                        !rates.known ? (
                          <span className="text-[11px] text-slate-500">—</span>
                        ) : (
                          <>
                            <span className={`font-mono text-[11px] ${pct === null ? "text-slate-300" : utilTone(pct)}`}>
                              {pct === null ? formatBps(value) : `${pct.toFixed(1)}%`}
                            </span>
                            {pct === null ? null : <div className="text-[10px] text-slate-500">{formatBps(value)}</div>}
                          </>
                        );
                      return (
                        <tr key={edge.id}>
                          <td className="text-xs text-slate-200">
                            {nodeNames.get(edge.source) ?? "Unknown"} ↔ {nodeNames.get(edge.target) ?? edge.peer_name}
                          </td>
                          <td className="font-mono text-[11px] text-slate-500">
                            {edge.source_interface || "—"} ↔ {edge.target_interface || "—"}
                          </td>
                          <td className="font-mono text-[11px] text-slate-300">
                            {rates.speed ? formatBps(rates.speed) : "—"}
                          </td>
                          <td>{cell(rates.down, rates.downPct)}</td>
                          <td>{cell(rates.up, rates.upPct)}</td>
                          <td>
                            <Badge tone={edge.mode === "manual" ? "info" : "muted"}>{edge.mode}</Badge>
                            {edge.shared_segment ? (
                              <div className="mt-1 text-[10px] text-amber-300/80">shared L2 segment</div>
                            ) : null}
                          </td>
                          <td>
                            <Badge tone={edgeTone(edge.status)}>{edge.status}</Badge>
                            {missingPort ? (
                              <div className="mt-1 text-[10px] text-amber-300/80">port not found on router</div>
                            ) : null}
                          </td>
                          <td className="text-[11px] text-slate-500">{formatAgo(edge.last_seen_at)}</td>
                          {canManage ? (
                            <td className="text-right">
                              {edge.mode === "manual" ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="text-rose-300/80 hover:text-rose-200"
                                  onClick={() => setDeleteTarget(edge)}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              ) : (
                                <span className="text-[10px] text-slate-600">auto</span>
                              )}
                            </td>
                          ) : null}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : null}

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title="Add manual link"
        description="Use this when neighbour discovery is disabled or the discovered ports are wrong. The link replaces any discovered link between the same routers."
        footer={
          <>
            <Button variant="ghost" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => addMutation.mutate()}
              loading={addMutation.isPending}
              disabled={
                !form.device_id ||
                !form.peer_device_id ||
                form.device_id === form.peer_device_id ||
                !form.interface.trim() ||
                !form.peer_interface.trim()
              }
            >
              <Plus className="h-4 w-4" /> Add link
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {formError ? <ErrorMessage message={formError} /> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Router A" htmlFor="topology-device-a">
              <Select
                id="topology-device-a"
                value={form.device_id}
                onChange={(event) =>
                  setForm({ ...form, device_id: event.target.value, interface: "" })
                }
              >
                <option value="">Select router</option>
                {routers.map((node) => (
                  <option key={node.id} value={node.device_id ?? ""}>
                    {node.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Router A interface" htmlFor="topology-interface-a" hint="Port on router A">
              <Input
                id="topology-interface-a"
                list="topology-interfaces-a"
                placeholder="ether5"
                value={form.interface}
                onChange={(event) => setForm({ ...form, interface: event.target.value })}
              />
              <datalist id="topology-interfaces-a">
                {(localDetail.data?.interfaces ?? []).map((iface) => (
                  <option key={iface.id} value={iface.name} />
                ))}
              </datalist>
            </Field>
            <Field label="Router B" htmlFor="topology-device-b">
              <Select
                id="topology-device-b"
                value={form.peer_device_id}
                onChange={(event) =>
                  setForm({ ...form, peer_device_id: event.target.value, peer_interface: "" })
                }
              >
                <option value="">Select router</option>
                {routers
                  .filter((node) => String(node.device_id) !== form.device_id)
                  .map((node) => (
                    <option key={node.id} value={node.device_id ?? ""}>
                      {node.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Router B interface" htmlFor="topology-interface-b" hint="Port on router B">
              <Input
                id="topology-interface-b"
                list="topology-interfaces-b"
                placeholder="ether1"
                value={form.peer_interface}
                onChange={(event) => setForm({ ...form, peer_interface: event.target.value })}
              />
              <datalist id="topology-interfaces-b">
                {(peerDetail.data?.interfaces ?? []).map((iface) => (
                  <option key={iface.id} value={iface.name} />
                ))}
              </datalist>
            </Field>
          </div>
        </div>
      </Modal>

      <Modal
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title="Remove manual link?"
        description="The routers are not changed. Only this manual link is removed from the topology view."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={removeMutation.isPending}
              onClick={() => deleteLinkId !== null && removeMutation.mutate(deleteLinkId)}
            >
              <Trash2 className="h-4 w-4" /> Remove link
            </Button>
          </>
        }
      >
        <p className="text-xs text-slate-500">
          {deleteTarget
            ? `${nodeNames.get(deleteTarget.source) ?? "Router"} ${deleteTarget.source_interface} ↔ ${
                nodeNames.get(deleteTarget.target) ?? deleteTarget.peer_name
              } ${deleteTarget.target_interface}`
            : ""}
        </p>
      </Modal>
    </div>
  );
}
