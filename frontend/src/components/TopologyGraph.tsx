import { useNavigate } from "react-router-dom";
import type { TopologyEdge, TopologyNode } from "../lib/api";
import { formatBps } from "../lib/format";

const WIDTH = 980;
const HEIGHT = 600;
const CENTER_X = WIDTH / 2;
const CENTER_Y = HEIGHT / 2;
const NODE_W = 172;
const NODE_H = 58;

const COLORS = {
  up: "#059669",
  down: "#dc2626",
  unknown: "#b45309",
  panel: "#ffffff",
  panel2: "#f7f8fa",
  line: "#e2e5ea",
  text: "#1f2937",
  muted: "#626b7a",
  accent: "#1d4ed8",
};

type Placed = { node: TopologyNode; x: number; y: number; angle: number };

function truncate(value: string, max: number) {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function statusColor(status: string) {
  if (status === "online") return COLORS.up;
  if (status === "offline" || status === "error") return COLORS.down;
  if (status === "pending") return COLORS.unknown;
  return "#9aa3af";
}

function edgeColor(status: TopologyEdge["status"]) {
  return status === "down" ? COLORS.down : status === "unknown" ? COLORS.unknown : COLORS.up;
}

function edgeSpeed(edge: TopologyEdge) {
  const speeds = [edge.source_speed_bps, edge.target_speed_bps].filter((value) => value > 0);
  return speeds.length ? Math.min(...speeds) : 0;
}

function edgeRates(edge: TopologyEdge) {
  const speed = edgeSpeed(edge);
  const usePeer = !edge.shared_segment;
  const sourceKnown = edge.source_interface_known;
  const targetKnown = usePeer && edge.target_interface_known;
  const known = sourceKnown || targetKnown;
  const down = Math.max(
    sourceKnown ? edge.source_rx_bps : 0,
    targetKnown ? edge.target_tx_bps : 0,
  );
  const up = Math.max(
    sourceKnown ? edge.source_tx_bps : 0,
    targetKnown ? edge.target_rx_bps : 0,
  );
  const pct = (value: number) => (speed > 0 ? (value / speed) * 100 : null);
  return { speed, down, up, known, downPct: pct(down), upPct: pct(up) };
}

function edgeUtil(edge: TopologyEdge) {
  const { downPct, upPct } = edgeRates(edge);
  const values = [downPct, upPct].filter((value): value is number => value !== null);
  return values.length ? Math.max(...values) : null;
}

function utilColor(util: number | null) {
  if (util === null) return COLORS.muted;
  if (util >= 90) return COLORS.down;
  if (util >= 70) return COLORS.unknown;
  return COLORS.up;
}

function edgeDetail(edge: TopologyEdge) {
  const { speed, down, up, known, downPct, upPct } = edgeRates(edge);
  const parts: string[] = [];
  if (speed) parts.push(formatBps(speed));
  if (known && downPct !== null && upPct !== null) {
    parts.push(`↓${downPct.toFixed(1)}% ↑${upPct.toFixed(1)}%`);
  } else if (known) {
    parts.push(`↓${formatBps(down)} ↑${formatBps(up)}`);
  }
  return parts.join(" · ");
}

function edgeTooltip(source: string, target: string, edge: TopologyEdge) {
  const { speed, down, up, known, downPct, upPct } = edgeRates(edge);
  const detail: string[] = [];
  if (speed) detail.push(`speed ${formatBps(speed)}`);
  if (known) {
    const downText = downPct !== null ? `${formatBps(down)} (${downPct.toFixed(1)}%)` : formatBps(down);
    const upText = upPct !== null ? `${formatBps(up)} (${upPct.toFixed(1)}%)` : formatBps(up);
    detail.push(`↓ downlink ${downText}`, `↑ uplink ${upText}`);
  }
  if (edge.shared_segment) {
    detail.push("shared L2 segment (MNDP/CDP only, no LLDP): peer counters ignored");
  }
  if (edge.source_interface_known) {
    detail.push(`A: ${formatBps(edge.source_rx_bps)} rx / ${formatBps(edge.source_tx_bps)} tx`);
  } else if (edge.source_interface) {
    detail.push(`A: port ${edge.source_interface} not found on router`);
  }
  if (!edge.shared_segment) {
    if (edge.target_interface_known) {
      detail.push(`B: ${formatBps(edge.target_rx_bps)} rx / ${formatBps(edge.target_tx_bps)} tx`);
    } else if (edge.target_interface) {
      detail.push(`B: port ${edge.target_interface} not found on router`);
    }
  }
  return `${source} ${edge.source_interface || "?"} ↔ ${target} ${edge.target_interface || edge.peer_name || "?"} (${edge.status}, ${edge.mode}) — ${detail.join("; ")}`;
}

function placeNodes(nodes: TopologyNode[], edges: TopologyEdge[]) {
  const routers = nodes.filter((node) => node.kind === "router");
  const externals = nodes.filter((node) => node.kind === "external");
  const placed = new Map<string, Placed>();
  if (routers.length === 0) return placed;

  const angles = new Map<string, number>();
  if (routers.length === 1) {
    placed.set(routers[0].id, { node: routers[0], x: CENTER_X, y: CENTER_Y, angle: 0 });
    angles.set(routers[0].id, 0);
  } else {
    const rx = 285;
    const ry = 195;
    routers.forEach((node, index) => {
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / routers.length;
      placed.set(node.id, {
        node,
        x: CENTER_X + rx * Math.cos(angle),
        y: CENTER_Y + ry * Math.sin(angle),
        angle,
      });
      angles.set(node.id, angle);
    });
  }

  const groups = new Map<string, TopologyNode[]>();
  for (const node of externals) {
    const linkedRouter = edges
      .filter((edge) => edge.source === node.id || edge.target === node.id)
      .map((edge) => (edge.source === node.id ? edge.target : edge.source))
      .find((id) => placed.get(id)?.node.kind === "router");
    const key = linkedRouter ?? "none";
    groups.set(key, [...(groups.get(key) ?? []), node]);
  }

  const outerRx = routers.length > 1 ? 395 : 235;
  const outerRy = routers.length > 1 ? 258 : 170;
  for (const [anchor, group] of groups) {
    const baseAngle = anchor === "none" ? -Math.PI / 2 : angles.get(anchor) ?? 0;
    group.forEach((node, index) => {
      const spread = 0.24;
      const angle = baseAngle + (index - (group.length - 1) / 2) * spread;
      const x = Math.min(Math.max(CENTER_X + outerRx * Math.cos(angle), NODE_W / 2 + 10), WIDTH - NODE_W / 2 - 10);
      const y = Math.min(Math.max(CENTER_Y + outerRy * Math.sin(angle), NODE_H / 2 + 10), HEIGHT - NODE_H / 2 - 10);
      placed.set(node.id, { node, x, y, angle });
    });
  }
  return placed;
}

export function TopologyGraph({ nodes, edges }: { nodes: TopologyNode[]; edges: TopologyEdge[] }) {
  const navigate = useNavigate();
  const placed = placeNodes(nodes, edges);
  const pairKey = (edge: TopologyEdge) => [edge.source, edge.target].sort().join("|");
  const pairGroups = new Map<string, TopologyEdge[]>();
  for (const edge of edges) {
    const key = pairKey(edge);
    pairGroups.set(key, [...(pairGroups.get(key) ?? []), edge]);
  }

  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-auto w-full min-w-[760px]" role="img">
        <rect x={0} y={0} width={WIDTH} height={HEIGHT} fill={COLORS.panel} />
        <g>
          {edges.map((edge) => {
            const source = placed.get(edge.source);
            const target = placed.get(edge.target);
            if (!source || !target) return null;
            const group = pairGroups.get(pairKey(edge)) ?? [edge];
            const index = group.indexOf(edge);
            const count = group.length;
            const dx = target.x - source.x;
            const dy = target.y - source.y;
            const length = Math.hypot(dx, dy) || 1;
            const bend = count > 1 ? (index - (count - 1) / 2) * 44 : 0;
            const midX = (source.x + target.x) / 2;
            const midY = (source.y + target.y) / 2;
            const controlX = midX + (-dy / length) * bend;
            const controlY = midY + (dx / length) * bend;
            const t = count > 1 ? 0.34 + (0.32 * index) / (count - 1) : 0.5;
            const labelX =
              (1 - t) * (1 - t) * source.x + 2 * (1 - t) * t * controlX + t * t * target.x;
            const labelY =
              (1 - t) * (1 - t) * source.y + 2 * (1 - t) * t * controlY + t * t * target.y;
            const label =
              edge.source_interface || edge.target_interface
                ? `${edge.source_interface || "?"} ↔ ${edge.target_interface || edge.peer_name || "?"}`
                : "";
            const detail = edgeDetail(edge);
            const util = edgeUtil(edge);
            return (
              <g key={edge.id}>
                <title>{edgeTooltip(source.node.name, target.node.name, edge)}</title>
                <path
                  d={`M ${source.x} ${source.y} Q ${controlX} ${controlY} ${target.x} ${target.y}`}
                  fill="none"
                  stroke={edgeColor(edge.status)}
                  strokeWidth={edge.status === "down" ? 2.4 : 1.6}
                  strokeOpacity={edge.status === "up" ? 0.75 : 0.95}
                  strokeDasharray={edge.mode === "manual" ? "7 5" : edge.shared_segment ? "2 3" : undefined}
                />
                {label ? (
                  <text
                    x={labelX}
                    y={labelY - 6}
                    textAnchor="middle"
                    fontSize={9.5}
                    fill={COLORS.muted}
                    stroke={COLORS.panel}
                    strokeWidth={4}
                    paintOrder="stroke"
                  >
                    {truncate(label, 30)}
                  </text>
                ) : null}
                {detail ? (
                  <text
                    x={labelX}
                    y={labelY + 7}
                    textAnchor="middle"
                    fontSize={9}
                    fontWeight={600}
                    fill={utilColor(util)}
                    stroke={COLORS.panel}
                    strokeWidth={4}
                    paintOrder="stroke"
                  >
                    {truncate(detail, 32)}
                  </text>
                ) : null}
                {edge.shared_segment ? (
                  <text
                    x={labelX}
                    y={labelY + 19}
                    textAnchor="middle"
                    fontSize={8}
                    fill={COLORS.unknown}
                    stroke={COLORS.panel}
                    strokeWidth={4}
                    paintOrder="stroke"
                  >
                    shared segment (MNDP/CDP)
                  </text>
                ) : null}
              </g>
            );
          })}
        </g>
        <g>
          {[...placed.values()].map(({ node, x, y }) => {
            const isRouter = node.kind === "router";
            const stroke =
              node.status === "offline" || node.status === "error"
                ? COLORS.down
                : node.status === "pending"
                  ? COLORS.unknown
                  : isRouter
                    ? COLORS.line
                    : "#c7cdd6";
            const subtitle = isRouter
              ? node.model || node.address || "Router"
              : node.address || "Unmanaged neighbour";
            return (
              <g
                key={node.id}
                transform={`translate(${x - NODE_W / 2}, ${y - NODE_H / 2})`}
                onClick={() => node.device_id && navigate(`/devices/${node.device_id}`)}
                className={node.device_id ? "cursor-pointer" : undefined}
              >
                <rect
                  width={NODE_W}
                  height={NODE_H}
                  rx={10}
                  fill={isRouter ? COLORS.panel : COLORS.panel2}
                  stroke={stroke}
                  strokeWidth={node.status === "offline" || node.status === "error" ? 2 : 1}
                  strokeDasharray={isRouter ? undefined : "5 4"}
                />
                <circle cx={15} cy={21} r={4.5} fill={statusColor(node.status)} />
                <text x={27} y={24} fontSize={12} fontWeight={600} fill={COLORS.text}>
                  {truncate(node.name, 21)}
                </text>
                <text x={13} y={42} fontSize={9.5} fill={COLORS.muted}>
                  {truncate(subtitle, 31)}
                </text>
                {!isRouter ? (
                  <text x={NODE_W - 10} y={24} textAnchor="end" fontSize={8} fill="#9aa3af">
                    NEIGHBOUR
                  </text>
                ) : null}
                {node.open_alerts > 0 ? (
                  <g>
                    <rect x={NODE_W - 40} y={32} width={30} height={16} rx={8} fill="#fef3c7" />
                    <text x={NODE_W - 25} y={43.5} textAnchor="middle" fontSize={9} fontWeight={600} fill="#b45309">
                      {node.open_alerts > 99 ? "99+" : node.open_alerts}
                    </text>
                  </g>
                ) : null}
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
