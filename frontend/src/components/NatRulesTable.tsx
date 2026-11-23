import clsx from "clsx";
import type { NatRule } from "../lib/api";
import { formatBytes } from "../lib/format";
import { Badge } from "./ui";

const countFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

function matchSummary(rule: NatRule) {
  const parts = [
    rule.protocol,
    rule.src_address ? `from ${rule.src_address}` : "",
    rule.dst_address ? `to ${rule.dst_address}` : "",
    rule.dst_port ? `port ${rule.dst_port}` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "any";
}

function translationSummary(rule: NatRule) {
  if (!rule.to_addresses && !rule.to_ports) return "—";
  return [rule.to_addresses, rule.to_ports ? `:${rule.to_ports}` : ""].filter(Boolean).join("");
}

function interfaceSummary(rule: NatRule) {
  const parts = [
    rule.in_interface ? `in ${rule.in_interface}` : "",
    rule.out_interface ? `out ${rule.out_interface}` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "—";
}

export function NatRulesTable({
  rules,
  maxHeightClass = "max-h-[420px]",
}: {
  rules: NatRule[];
  maxHeightClass?: string;
}) {
  if (!rules.length) {
    return (
      <div className="px-5 py-8 text-center text-xs text-slate-500">
        No NAT rules were collected from this router yet.
      </div>
    );
  }
  return (
    <div className={clsx("overflow-auto", maxHeightClass)}>
      <table className="table-base min-w-[900px]">
        <thead className="sticky top-0 z-10 bg-panel">
          <tr>
            <th className="w-12 text-right">#</th>
            <th>Chain</th>
            <th>Action</th>
            <th>Match</th>
            <th>Translation</th>
            <th>Interfaces</th>
            <th className="text-right">Packets</th>
            <th className="text-right">Bytes</th>
            <th>Comment</th>
            <th>State</th>
          </tr>
        </thead>
        <tbody>
          {rules.map((rule, index) => (
            <tr key={rule.id} className={rule.disabled ? "opacity-60" : undefined}>
              <td className="text-right font-mono text-[11px] text-slate-500">{index + 1}</td>
              <td className="font-mono text-xs text-slate-300">{rule.chain || "—"}</td>
              <td>
                <Badge tone={rule.action === "masquerade" ? "info" : "muted"}>{rule.action || "—"}</Badge>
              </td>
              <td className="text-xs text-slate-400">{matchSummary(rule)}</td>
              <td className="font-mono text-xs text-slate-300">{translationSummary(rule)}</td>
              <td className="font-mono text-[11px] text-slate-400">{interfaceSummary(rule)}</td>
              <td className="text-right font-mono text-xs text-slate-300">
                {countFormatter.format(rule.packets)}
              </td>
              <td className="text-right font-mono text-xs text-slate-300">{formatBytes(rule.bytes)}</td>
              <td className="max-w-[220px] truncate text-xs text-slate-500" title={rule.comment}>
                {rule.comment || "—"}
              </td>
              <td>
                {rule.disabled ? (
                  <Badge tone="muted">disabled</Badge>
                ) : rule.dynamic ? (
                  <Badge tone="info">dynamic</Badge>
                ) : (
                  <Badge tone="success" dot>
                    active
                  </Badge>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
