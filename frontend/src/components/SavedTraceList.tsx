import { useEffect, useState } from "react";
import { ChevronDown, Clock3 } from "lucide-react";
import type { TraceRun } from "../lib/api";
import { formatAgo, formatDateTime } from "../lib/format";
import { TracerouteTable } from "./TracerouteTable";

export function SavedTraceList({ runs, showDevice = false }: { runs: TraceRun[]; showDevice?: boolean }) {
  const [expanded, setExpanded] = useState<number | null>(null);

  useEffect(() => {
    setExpanded(runs[0]?.id ?? null);
  }, [runs]);

  return (
    <div className="space-y-2">
      {runs.map((run) => {
        const open = expanded === run.id;
        return (
          <div
            key={run.id}
            className={`overflow-hidden rounded-md border transition ${
              open ? "border-accent/40" : "border-line/70"
            }`}
          >
            <button
              type="button"
              onClick={() => setExpanded(open ? null : run.id)}
              className="flex w-full flex-wrap items-center gap-2 px-3.5 py-2.5 text-left text-xs transition hover:bg-panel2/60"
            >
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform ${open ? "" : "-rotate-90"}`}
              />
              <span className="font-mono text-slate-200">{run.target}</span>
              {showDevice ? <span className="text-slate-500">from {run.device_name ?? "router"}</span> : null}
              {run.source_interface || run.source_ip ? (
                <span className="truncate text-slate-600">via {run.source_interface || run.source_ip}</span>
              ) : null}
              <span className="ml-auto flex shrink-0 items-center gap-2 text-[11px] text-slate-500">
                <span>{run.hops} hops</span>
                <span className="flex items-center gap-1">
                  <Clock3 className="h-3 w-3" /> {formatAgo(run.created_at)}
                </span>
              </span>
            </button>
            {open ? (
              <div className="space-y-2.5 border-t border-line/60 px-3.5 py-3">
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                  <span>Ran {formatDateTime(run.created_at)}</span>
                  {Object.entries(run.summary).map(([key, value]) => (
                    <span
                      key={key}
                      className="rounded border border-line bg-panel2/70 px-2 py-0.5 font-mono text-slate-300"
                    >
                      <span className="text-slate-500">{key}:</span> {String(value)}
                    </span>
                  ))}
                </div>
                {run.rows.length ? (
                  <TracerouteTable rows={run.rows} />
                ) : (
                  <p className="text-[11px] text-slate-500">This trace recorded no hops.</p>
                )}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
