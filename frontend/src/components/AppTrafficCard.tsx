import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { PieChart } from "lucide-react";
import { api, type AppTrafficDevice } from "../lib/api";
import { formatAgo, formatBps, formatBytes, formatTime } from "../lib/format";
import { Card, CardHeader, ErrorMessage } from "./ui";

const CATEGORY_COLORS: Record<string, string> = {
  facebook: "#1877F2",
  youtube: "#FF3B30",
  tiktok: "#25F4EE",
  telegram: "#229ED9",
  vpn: "#8B5CF6",
  cdn: "#F59E0B",
  other: "#64748B",
};

function colorFor(id: string) {
  return CATEGORY_COLORS[id] ?? "#64748B";
}

function Legend({ categories }: { categories: { id: string; label: string }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400">
      {categories.map((category) => (
        <span key={category.id} className="flex items-center gap-1">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: colorFor(category.id) }} />
          {category.label}
        </span>
      ))}
    </div>
  );
}

function emptyMessage(device: AppTrafficDevice) {
  switch (device.status) {
    case "no_flow_detail":
      return `This router (RouterOS ${device.routeros_version || "older"}) only returns aggregate torch counters, so flows can't be split per app. Per-flow torch over REST needs a newer RouterOS release.`;
    case "torch_404":
      return "The router's torch tool did not start (busy with another capture or unsupported) — the next scan retries with a shorter capture window.";
    case "error":
      return "The last capture failed on the router's management link — retrying on the next scan.";
    case "no_traffic":
      return "The last capture saw no traffic on the upstream interface — retrying on the next scan.";
    case "no_interface":
      return "No upstream interface was found on this router.";
    default:
      return "No sample yet — the next scan runs within a few minutes.";
  }
}

function DeviceRow({
  device,
  categories,
}: {
  device: AppTrafficDevice;
  categories: { id: string; label: string }[];
}) {
  const total = device.total_bps || 0;
  const trendMax = Math.max(1, ...device.trend.map((point) => point.total_bps));
  return (
    <div className="rounded-md border border-line/70 bg-panel2/30 p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            to={`/devices/${device.device_id}`}
            className="text-sm font-medium text-slate-200 hover:text-accent"
          >
            {device.device_name}
          </Link>
          <p className="text-[11px] text-slate-500">
            {device.interface_name ? `Sampled on ${device.interface_name}` : "Not sampled yet"}
            {device.sampled_at ? ` · ${formatAgo(device.sampled_at)}` : ""}
          </p>
        </div>
        <div className="text-right">
          <p className="font-mono text-sm text-slate-200">{device.sampled_at ? formatBps(total) : "—"}</p>
          <p className="text-[10px] uppercase tracking-[0.08em] text-slate-500">sampled rate</p>
          {device.sampled_at && device.total_bytes > 0 ? (
            <p className="text-[10px] text-slate-500">{formatBytes(device.total_bytes)} · 24h</p>
          ) : null}
        </div>
      </div>

      {device.sampled_at ? (
        <>
          <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-panel2/80">
            {total
              ? categories.map((category) => {
                  const share = (device.categories[category.id] ?? 0) / total;
                  if (share <= 0) return null;
                  return (
                    <div
                      key={category.id}
                      title={`${category.label}: ${formatBps(device.categories[category.id])} (${Math.round(share * 100)}%)${
                        device.volume_bytes[category.id] ? ` · ${formatBytes(device.volume_bytes[category.id])} / 24h` : ""
                      }`}
                      style={{ width: `${share * 100}%`, background: colorFor(category.id) }}
                    />
                  );
                })
              : null}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[10px]">
            {categories.map((category) => (
              <span key={category.id} className="flex items-center gap-1 text-slate-400">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: colorFor(category.id) }} />
                <span className="text-slate-300">{category.label}</span>
                <span className="font-mono text-slate-500">{formatBps(device.categories[category.id] ?? 0)}</span>
                {device.volume_bytes[category.id] ? (
                  <span className="font-mono text-slate-600">· {formatBytes(device.volume_bytes[category.id])}</span>
                ) : null}
              </span>
            ))}
          </div>
          {device.trend.length > 1 ? (
            <div className="mt-3">
              <div className="flex h-10 items-end gap-[2px]">
                {device.trend.map((point) => {
                  const height = Math.max(4, (point.total_bps / trendMax) * 100);
                  return (
                    <div
                      key={point.hour}
                      className="flex h-full flex-1 flex-col justify-end"
                      title={`${formatTime(point.hour)} · ${formatBps(point.total_bps)}`}
                    >
                      <div className="flex w-full flex-col-reverse" style={{ height: `${height}%` }}>
                        {point.total_bps
                          ? categories.map((category) => {
                              const value = point.categories[category.id] ?? 0;
                              if (value <= 0) return null;
                              return (
                                <div
                                  key={category.id}
                                  style={{
                                    height: `${(value / point.total_bps) * 100}%`,
                                    background: colorFor(category.id),
                                  }}
                                />
                              );
                            })
                          : null}
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="mt-1 text-right text-[10px] text-slate-600">last 24h · hourly average</p>
            </div>
          ) : null}
        </>
      ) : (
        <p className="mt-2 text-[11px] text-slate-600">{emptyMessage(device)}</p>
      )}
    </div>
  );
}

export function AppTrafficCard() {
  const query = useQuery({
    queryKey: ["dashboard-app-traffic"],
    queryFn: api.dashboardAppTraffic,
    refetchInterval: 60000,
  });
  const categories = query.data?.categories ?? [];
  const devices = query.data?.devices ?? [];

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <PieChart className="h-4 w-4 text-slate-400" /> Traffic by application
          </span>
        }
        subtitle="Sampled from each router's upstream interface every 5 minutes · classified by DNS name, IP range, ASN and port · 24h volume estimated from successful samples · CDN = Akamai, Cloudflare, Fastly, CDN77, Netflix · Other = unclassified peering or local traffic"
        actions={<Legend categories={categories} />}
      />
      <div className="space-y-3 px-5 py-4">
        {query.isError ? (
          <ErrorMessage
            message={query.error instanceof Error ? query.error.message : "Unable to load application traffic"}
          />
        ) : null}
        {query.isLoading ? (
          <div className="flex h-24 items-center justify-center text-xs text-slate-500">
            Loading application traffic…
          </div>
        ) : null}
        {!query.isLoading && !query.isError && !devices.length ? (
          <div className="flex h-24 flex-col items-center justify-center gap-1 text-xs text-slate-500">
            <PieChart className="h-5 w-5 text-slate-600" />
            No devices to classify yet.
          </div>
        ) : null}
        {!query.isLoading && !query.isError
          ? devices.map((device) => (
              <DeviceRow key={device.device_id} device={device} categories={categories} />
            ))
          : null}
      </div>
    </Card>
  );
}
