import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, LineChart, Plus } from "lucide-react";
import { api, type Device, type NocGraph } from "../lib/api";
import { usePermissions } from "../lib/permissions";
import {
  DEFAULT_TRAFFIC_WINDOW,
  InterfaceTrafficPanel,
  type RangeKey,
  type TrafficWindow,
} from "./InterfaceTrafficSection";
import { ProbeGraphPanel } from "./ProbeGraphPanel";
import { Button, Card, CardHeader, EmptyState, ErrorMessage, Field, IconButton, Select } from "./ui";

const RANGE_KEYS: RangeKey[] = ["1h", "2h", "6h", "24h", "7d", "custom"];
const MAX_GRAPHS = 12;

function normalizeRange(value: string): RangeKey {
  return (RANGE_KEYS as string[]).includes(value) ? (value as RangeKey) : "24h";
}

function toWindow(graph: NocGraph): TrafficWindow {
  return { range: normalizeRange(graph.range), customStart: graph.custom_start, customEnd: graph.custom_end };
}

function sortInterfaces(device: Device | undefined) {
  return [...(device?.interfaces ?? [])].sort(
    (left, right) => Number(right.running) - Number(left.running) || left.name.localeCompare(right.name)
  );
}

function GraphHeading({
  device,
  deviceId,
  index,
  total,
  canManage,
  onMove,
}: {
  device: Device | undefined;
  deviceId: number;
  index: number;
  total: number;
  canManage: boolean;
  onMove: (direction: "earlier" | "later") => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-1">
      <p className="truncate text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
        {device?.name ?? `Device ${deviceId}`}
        {device?.host ? <span className="ml-1.5 font-normal normal-case text-slate-600">{device.host}</span> : null}
      </p>
      <div className="flex shrink-0 items-center gap-1">
        {canManage ? (
          <>
            <IconButton
              label="Move graph earlier"
              className="h-6 w-6"
              disabled={index === 0}
              onClick={() => onMove("earlier")}
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </IconButton>
            <IconButton
              label="Move graph later"
              className="h-6 w-6"
              disabled={index === total - 1}
              onClick={() => onMove("later")}
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </IconButton>
          </>
        ) : null}
        <Link
          to={`/devices/${deviceId}/dashboard`}
          className="ml-1 text-[10px] text-slate-500 transition hover:text-slate-300"
        >
          open device
        </Link>
      </div>
    </div>
  );
}

function TrafficGraph({
  graph,
  device,
  index,
  total,
  canManage,
  onChange,
  onMove,
  onRemove,
}: {
  graph: NocGraph;
  device: Device | undefined;
  index: number;
  total: number;
  canManage: boolean;
  onChange: (graph: NocGraph) => void;
  onMove: (direction: "earlier" | "later") => void;
  onRemove: () => void;
}) {
  const deviceQuery = useQuery({
    queryKey: ["device", graph.device_id],
    queryFn: () => api.devices.get(graph.device_id),
  });
  const resolved = deviceQuery.data ?? device;
  const iface = resolved?.interfaces?.find((item) => item.name === graph.interface);
  const missing = deviceQuery.isSuccess && !iface;

  return (
    <div className="min-w-0 space-y-1.5">
      <GraphHeading
        device={resolved}
        deviceId={graph.device_id}
        index={index}
        total={total}
        canManage={canManage}
        onMove={onMove}
      />
      {missing ? (
        <p className="rounded border border-dashed border-amber-500/40 px-2 py-1 text-[10px] text-amber-300">
          {graph.interface} is not reported by this device right now; history may still render.
        </p>
      ) : null}
      <InterfaceTrafficPanel
        deviceId={graph.device_id}
        name={graph.interface}
        iface={iface}
        selection={toWindow(graph)}
        onSelectionChange={canManage ? (selection) => onChange({ ...graph, ...windowToFields(selection) }) : undefined}
        onRemove={canManage ? onRemove : undefined}
      />
    </div>
  );
}

function windowToFields(selection: TrafficWindow) {
  return {
    range: selection.range,
    custom_start: selection.customStart,
    custom_end: selection.customEnd,
  };
}

function PingGraph({
  graph,
  device,
  index,
  total,
  canManage,
  onChange,
  onMove,
  onRemove,
}: {
  graph: NocGraph;
  device: Device | undefined;
  index: number;
  total: number;
  canManage: boolean;
  onChange: (graph: NocGraph) => void;
  onMove: (direction: "earlier" | "later") => void;
  onRemove: () => void;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <GraphHeading
        device={device}
        deviceId={graph.device_id}
        index={index}
        total={total}
        canManage={canManage}
        onMove={onMove}
      />
      <ProbeGraphPanel
        deviceId={graph.device_id}
        target={graph.target}
        label={graph.label}
        selection={toWindow(graph)}
        onSelectionChange={canManage ? (selection) => onChange({ ...graph, ...windowToFields(selection) }) : undefined}
        onRemove={canManage ? onRemove : undefined}
      />
    </div>
  );
}

export function NocGraphBoard() {
  const boardQuery = useQuery({
    queryKey: ["noc-board"],
    queryFn: api.nocBoard,
    staleTime: 10000,
    refetchInterval: 30000,
  });
  const devicesQuery = useQuery({ queryKey: ["devices"], queryFn: () => api.devices.list() });
  const devices = devicesQuery.data ?? [];
  const queryClient = useQueryClient();

  const [graphs, setGraphs] = useState<NocGraph[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const pendingRef = useRef<Record<string, NocGraph>>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [kind, setKind] = useState<"traffic" | "ping">("traffic");
  const [deviceId, setDeviceId] = useState<number | null>(null);
  const [ifaceName, setIfaceName] = useState("");
  const [target, setTarget] = useState("");
  const [notice, setNotice] = useState("");

  const applyBoard = (next: NocGraph[]) => {
    setGraphs(next);
    queryClient.setQueryData(["noc-board"], { graphs: next });
  };

  useEffect(() => {
    if (!boardQuery.data) return;
    if (Object.keys(pendingRef.current).length > 0) return;
    setGraphs(boardQuery.data.graphs ?? []);
  }, [boardQuery.data]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const flushUpdates = async () => {
    const entries = Object.values(pendingRef.current);
    pendingRef.current = {};
    if (entries.length === 0) return;
    setSaving(true);
    setSaveError("");
    try {
      let latest: NocGraph[] | null = null;
      for (const entry of entries) {
        const board = await api.updateNocGraph(entry.id, entry);
        latest = board.graphs;
      }
      if (latest && Object.keys(pendingRef.current).length === 0) applyBoard(latest);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not save the graph range.");
      void boardQuery.refetch();
    } finally {
      setSaving(false);
    }
  };

  const queueUpdate = (next: NocGraph) => {
    applyBoard(graphs.map((graph) => (graph.id === next.id ? next : graph)));
    pendingRef.current[next.id] = next;
    setSaveError("");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      void flushUpdates();
    }, 500);
  };

  const deviceQuery = useQuery({
    queryKey: ["device", deviceId ?? "none"],
    queryFn: () => api.devices.get(deviceId!),
    enabled: pickerOpen && kind === "traffic" && deviceId != null,
  });
  const upstreamQuery = useQuery({
    queryKey: ["device-upstream", deviceId ?? "none"],
    queryFn: () => api.devices.upstream(deviceId!),
    enabled: pickerOpen && deviceId != null,
  });

  const interfaces = useMemo(() => sortInterfaces(deviceQuery.data), [deviceQuery.data]);
  const targets = upstreamQuery.data?.targets ?? [];

  useEffect(() => {
    if (!pickerOpen || deviceId != null || devices.length === 0) return;
    setDeviceId(devices[0].id);
  }, [pickerOpen, deviceId, devices]);

  useEffect(() => {
    if (!pickerOpen || kind !== "traffic" || !deviceQuery.data) return;
    if (!upstreamQuery.isFetched) return;
    if (ifaceName && interfaces.some((item) => item.name === ifaceName)) return;
    const preferred = upstreamQuery.data?.effective_interface;
    const preferredExists = preferred && interfaces.some((item) => item.name === preferred);
    setIfaceName(preferredExists ? preferred : interfaces[0]?.name ?? "");
  }, [pickerOpen, kind, deviceQuery.data, interfaces, ifaceName, upstreamQuery.data, upstreamQuery.isFetched]);

  useEffect(() => {
    if (!pickerOpen || kind !== "ping" || !upstreamQuery.data) return;
    if (target && targets.some((item) => item.target === target)) return;
    setTarget(targets[0]?.target ?? "");
  }, [pickerOpen, kind, upstreamQuery.data, targets, target]);

  const duplicate = graphs.some((graph) =>
    kind === "traffic"
      ? graph.kind === "traffic" && graph.device_id === deviceId && graph.interface === ifaceName
      : graph.kind === "ping" && graph.device_id === deviceId && graph.target === target
  );
  const atLimit = graphs.length >= MAX_GRAPHS;
  const canAdd =
    deviceId != null &&
    !duplicate &&
    !atLimit &&
    (kind === "traffic" ? Boolean(ifaceName) : Boolean(target));

  const changeKind = (next: "traffic" | "ping") => {
    setKind(next);
    setIfaceName("");
    setTarget("");
    setNotice("");
  };

  const changeDevice = (value: string) => {
    setDeviceId(value ? Number(value) : null);
    setIfaceName("");
    setTarget("");
    setNotice("");
  };

  const addGraph = async () => {
    if (!canAdd || deviceId == null) return;
    const entry: Omit<NocGraph, "id"> =
      kind === "traffic"
        ? {
            kind: "traffic",
            device_id: deviceId,
            interface: ifaceName,
            target: "",
            label: "",
            ...windowToFields(DEFAULT_TRAFFIC_WINDOW),
          }
        : {
            kind: "ping",
            device_id: deviceId,
            interface: "",
            target,
            label: targets.find((item) => item.target === target)?.label ?? "",
            ...windowToFields({ ...DEFAULT_TRAFFIC_WINDOW, range: "6h" }),
          };
    setSaving(true);
    setSaveError("");
    try {
      const board = await api.addNocGraph(entry);
      applyBoard(board.graphs);
      setNotice(kind === "traffic" ? `Added ${ifaceName}.` : `Added ping graph for ${target}.`);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not add the graph.");
    } finally {
      setSaving(false);
    }
  };

  const updateGraph = (next: NocGraph) => queueUpdate(next);

  const removeGraph = async (id: string) => {
    delete pendingRef.current[id];
    applyBoard(graphs.filter((graph) => graph.id !== id));
    setSaving(true);
    setSaveError("");
    try {
      const board = await api.removeNocGraph(id);
      if (Object.keys(pendingRef.current).length === 0) applyBoard(board.graphs);
      setNotice("Graph removed.");
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not remove the graph.");
      void boardQuery.refetch();
    } finally {
      setSaving(false);
    }
  };

  const moveGraph = async (id: string, direction: "earlier" | "later") => {
    const index = graphs.findIndex((graph) => graph.id === id);
    const target = direction === "earlier" ? index - 1 : index + 1;
    if (index < 0 || target < 0 || target >= graphs.length) return;
    const next = [...graphs];
    [next[index], next[target]] = [next[target], next[index]];
    applyBoard(next);
    setSaveError("");
    setSaving(true);
    try {
      const board = await api.moveNocGraph(id, direction);
      if (Object.keys(pendingRef.current).length === 0) applyBoard(board.graphs);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not reorder the graph.");
      void boardQuery.refetch();
    } finally {
      setSaving(false);
    }
  };

  const deviceById = useMemo(() => new Map(devices.map((device) => [device.id, device])), [devices]);
  const { permissions } = usePermissions();
  const canEdit = permissions.noc_board_manage;

  return (
    <Card>
      <CardHeader
        title="Team graphs"
        subtitle="Bandwidth and ping graphs the NOC team picks: choose any router, any interface or probe target, and the range. The layout is shared with everyone signed in."
        actions={
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-500">
              {graphs.length}/{MAX_GRAPHS}
              {saving ? " · saving…" : ""}
            </span>
            {canEdit ? (
              <Button
                variant={pickerOpen ? "ghost" : "secondary"}
                size="sm"
                onClick={() => {
                  setPickerOpen((open) => !open);
                  setNotice("");
                }}
              >
                {pickerOpen ? "Close" : (
                  <>
                    <Plus className="h-3.5 w-3.5" /> Add graph
                  </>
                )}
              </Button>
            ) : null}
          </div>
        }
      />

      {canEdit && pickerOpen ? (
        <div className="border-b border-line/60 bg-panel2/20 px-5 py-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Graph" className="w-52">
              <Select value={kind} onChange={(event) => changeKind(event.target.value as "traffic" | "ping")}>
                <option value="traffic">Interface bandwidth</option>
                <option value="ping">Ping / probe</option>
              </Select>
            </Field>
            <Field label="Router" className="w-56">
              <Select value={deviceId ?? ""} onChange={(event) => changeDevice(event.target.value)}>
                <option value="">Select a router…</option>
                {devices.map((device) => (
                  <option key={device.id} value={device.id}>
                    {device.name}
                    {device.status !== "online" ? ` (${device.status})` : ""}
                  </option>
                ))}
              </Select>
            </Field>
            {kind === "traffic" ? (
              <Field
                label="Interface"
                className="w-64"
                hint={
                  deviceQuery.isLoading
                    ? "Loading interfaces…"
                    : interfaces.length === 0 && deviceId != null
                      ? "This device has not reported interfaces yet."
                      : undefined
                }
              >
                <Select value={ifaceName} onChange={(event) => setIfaceName(event.target.value)}>
                  {interfaces.length === 0 ? <option value="">No interfaces</option> : null}
                  {interfaces.map((iface) => (
                    <option key={iface.name} value={iface.name}>
                      {iface.name}
                      {iface.running ? "" : " (down)"}
                      {iface.disabled ? " (disabled)" : ""}
                      {iface.comment ? ` · ${iface.comment}` : ""}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : (
              <Field
                label="Ping target"
                className="w-64"
                hint={
                  upstreamQuery.isLoading
                    ? "Loading probe targets…"
                    : targets.length === 0 && deviceId != null
                      ? "No probe targets yet. Enable upstream monitoring on the device first."
                      : undefined
                }
              >
                <Select value={target} onChange={(event) => setTarget(event.target.value)}>
                  {targets.length === 0 ? <option value="">No targets</option> : null}
                  {targets.map((item) => (
                    <option key={item.target} value={item.target}>
                      {item.label || item.kind} · {item.target}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Button variant="primary" size="sm" onClick={addGraph} disabled={!canAdd}>
              <Plus className="h-3.5 w-3.5" /> Add
            </Button>
          </div>
          <p className="mt-2 text-[11px] text-slate-500">
            {atLimit
              ? `The board holds up to ${MAX_GRAPHS} graphs. Remove one to add another.`
              : duplicate
                ? "That graph is already on the board."
                : notice || "Each graph keeps its own range. Use the arrows above a graph to reorder it."}
          </p>
        </div>
      ) : null}

      {saveError ? (
        <p className="border-b border-line/60 px-5 py-2 text-[11px] text-rose-300">{saveError}</p>
      ) : null}

      {boardQuery.isLoading ? (
        <p className="px-5 py-10 text-center text-xs text-slate-500">Loading the team board…</p>
      ) : boardQuery.isError ? (
        <div className="px-5 py-5">
          <ErrorMessage
            message={boardQuery.error instanceof Error ? boardQuery.error.message : "Could not load the NOC board."}
          />
        </div>
      ) : graphs.length === 0 ? (
        <EmptyState
          icon={LineChart}
          title="No graphs on the board yet"
          description={
            canEdit
              ? "Add bandwidth graphs for any router interface and ping graphs for probe targets. Choices are saved on the server so the whole NOC team sees the same board."
              : "Ask a super admin to add bandwidth or ping graphs to the shared board."
          }
          action={
            canEdit ? (
              <Button variant="secondary" size="sm" onClick={() => setPickerOpen(true)}>
                <Plus className="h-3.5 w-3.5" /> Add the first graph
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 px-5 py-5 xl:grid-cols-2">
          {graphs.map((graph, index) =>
            graph.kind === "traffic" ? (
              <TrafficGraph
                key={graph.id}
                graph={graph}
                device={deviceById.get(graph.device_id)}
                index={index}
                total={graphs.length}
                canManage={canEdit}
                onChange={updateGraph}
                onMove={(direction) => void moveGraph(graph.id, direction)}
                onRemove={() => void removeGraph(graph.id)}
              />
            ) : (
              <PingGraph
                key={graph.id}
                graph={graph}
                device={deviceById.get(graph.device_id)}
                index={index}
                total={graphs.length}
                canManage={canEdit}
                onChange={updateGraph}
                onMove={(direction) => void moveGraph(graph.id, direction)}
                onRemove={() => void removeGraph(graph.id)}
              />
            )
          )}
        </div>
      )}
    </Card>
  );
}
