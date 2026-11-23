const columnLabels: Record<string, string> = {
  hop: "Hop",
  host: "Host",
  loss: "Loss",
  sent: "Sent",
  last: "Last",
  avg: "Avg",
  best: "Best",
  worst: "Worst",
  status: "Status",
  asn: "AS",
  org: "Organization",
};

export function TracerouteTable({ rows }: { rows: Record<string, string>[] }) {
  const columns = rows.length ? Array.from(new Set(rows.flatMap((row) => Object.keys(row)))) : [];
  const hasNetworkInfo = rows.some((row) => "asn" in row || "org" in row);
  const showStatus = !hasNetworkInfo || rows.some((row) => (row.status ?? "").trim() !== "");

  if (hasNetworkInfo) {
    return (
      <div className="overflow-x-auto rounded-md border border-line">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line bg-panel2 text-[10px] font-semibold uppercase tracking-[0.09em] text-slate-500">
              <th className="px-2 py-2">Hop</th>
              <th className="px-2 py-2">Host / AS</th>
              <th className="px-2 py-2">Loss</th>
              <th className="px-2 py-2">Sent</th>
              <th className="px-2 py-2">Last</th>
              <th className="px-2 py-2">Avg</th>
              <th className="px-2 py-2">Best</th>
              <th className="px-2 py-2">Worst</th>
              {showStatus ? <th className="px-2 py-2">Status</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index} className="border-b border-line/70 last:border-b-0 hover:bg-panel2/60">
                <td className="px-2 py-2 font-mono text-xs text-slate-400">{row.hop}</td>
                <td className="min-w-[140px] px-2 py-2">
                  <div
                    className={`break-all font-mono text-xs ${
                      row.host === "*" ? "text-slate-600" : "text-slate-200"
                    }`}
                  >
                    {row.host}
                  </div>
                  {row.asn || row.org ? (
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      {row.asn ? (
                        <span className="rounded border border-line bg-panel2 px-1 py-px font-mono text-[10px] text-slate-400">
                          {row.asn}
                        </span>
                      ) : null}
                      {row.org ? (
                        <span className="text-[10px] leading-snug text-slate-500">{row.org}</span>
                      ) : null}
                    </div>
                  ) : null}
                </td>
                <td className="whitespace-nowrap px-1.5 py-2 font-mono text-xs text-slate-300">
                  {row.loss || "—"}
                </td>
                <td className="whitespace-nowrap px-1.5 py-2 font-mono text-xs text-slate-300">
                  {row.sent || "—"}
                </td>
                <td className="whitespace-nowrap px-1.5 py-2 font-mono text-xs text-slate-300">
                  {row.last || "—"}
                </td>
                <td className="whitespace-nowrap px-1.5 py-2 font-mono text-xs text-slate-300">
                  {row.avg || "—"}
                </td>
                <td className="whitespace-nowrap px-1.5 py-2 font-mono text-xs text-slate-300">
                  {row.best || "—"}
                </td>
                <td className="whitespace-nowrap px-1.5 py-2 font-mono text-xs text-slate-300">
                  {row.worst || "—"}
                </td>
                {showStatus ? (
                  <td className="whitespace-nowrap px-1.5 py-2 font-mono text-xs text-slate-400">
                    {row.status || "—"}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-md border border-line">
      <table className="table-base">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column}>{columnLabels[column] ?? column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {columns.map((column) => (
                <td
                  key={column}
                  className={`font-mono text-xs ${
                    column === "host"
                      ? row[column] === "*"
                        ? "break-all text-slate-600"
                        : "break-all text-slate-300"
                      : "whitespace-nowrap text-slate-300"
                  }`}
                >
                  {String(row[column] ?? "—")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
