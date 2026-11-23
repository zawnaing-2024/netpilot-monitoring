import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Building2,
  LayoutDashboard,
  Plus,
  RefreshCw,
  Router,
  Search,
} from "lucide-react";
import { api, isAdmin, type Device } from "../lib/api";
import { usePermissions } from "../lib/permissions";
import { formatAddress, formatAgo, formatUptime, percent } from "../lib/format";
import DeviceFormModal from "../components/DeviceFormModal";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorMessage,
  Input,
  LinkButton,
  LoadingBlock,
  PageHeader,
  ProgressBar,
  Select,
  StatusBadge,
  SuccessMessage,
} from "../components/ui";

export default function DevicesPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { permissions } = usePermissions();
  const canEdit = permissions.devices_manage;
  const admin = isAdmin();
  const [siteFilter, setSiteFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [search, setSearch] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [polling, setPolling] = useState(false);
  const [pollNotice, setPollNotice] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    const state = location.state as { openNew?: boolean } | null;
    if (state?.openNew) {
      setFormOpen(true);
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.state, location.pathname, navigate]);

  const sitesQuery = useQuery({ queryKey: ["sites"], queryFn: api.sites.list });
  const devicesQuery = useQuery({
    queryKey: ["devices", { siteFilter, statusFilter }],
    queryFn: () =>
      api.devices.list({
        site_id: siteFilter ? Number(siteFilter) : undefined,
        status: statusFilter || undefined,
      }),
    refetchInterval: 20000,
  });

  const devices = (devicesQuery.data ?? []).filter((device) => {
    if (!search.trim()) return true;
    const query = search.toLowerCase();
    return (
      device.name.toLowerCase().includes(query) ||
      device.host.toLowerCase().includes(query) ||
      (device.identity ?? "").toLowerCase().includes(query) ||
      (device.site_name ?? "").toLowerCase().includes(query)
    );
  });

  const sites = sitesQuery.data ?? [];
  const allSelected = devices.length > 0 && devices.every((device) => selected.has(device.id));

  const toggleSelected = (deviceId: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(deviceId)) next.delete(deviceId);
      else next.add(deviceId);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(devices.map((device) => device.id)));
  };

  const pollSelected = async () => {
    const targets = devices.filter((device) => selected.has(device.id));
    if (!targets.length) return;
    setPolling(true);
    setPollNotice(null);
    let polled = 0;
    const failures: string[] = [];
    for (const device of targets) {
      try {
        const result = await api.devices.poll(device.id);
        if (result.result?.ok) polled += 1;
        else failures.push(`${device.name}: ${result.result?.error ?? "poll failed"}`);
      } catch (error) {
        failures.push(`${device.name}: ${error instanceof Error ? error.message : "request failed"}`);
      }
    }
    setPolling(false);
    setSelected(new Set());
    setPollNotice(
      failures.length
        ? { ok: false, message: `Polled ${polled} of ${targets.length}. ${failures.join(" · ")}` }
        : { ok: true, message: `Polled ${polled} device(s) successfully.` }
    );
    void devicesQuery.refetch();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Inventory"
        title="Devices"
        description="Every MikroTik router NetPilot monitors, with live health, resource usage and poll state."
        actions={
          <>
            <Button
              variant="ghost"
              onClick={() => devicesQuery.refetch()}
              loading={devicesQuery.isFetching}
            >
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
            {canEdit ? (
              <Button onClick={() => setFormOpen(true)} disabled={sites.length === 0}>
                <Plus className="h-4 w-4" /> Add device
              </Button>
            ) : null}
          </>
        }
      />

      {sitesQuery.data && sites.length === 0 ? (
        <Card>
          <EmptyState
            icon={Building2}
            title="Create a site first"
            description="Devices belong to a site so alerts and diagnoses can roll up across branches."
            action={
              <LinkButton to="/sites">
                <Plus className="h-4 w-4" /> Create site
              </LinkButton>
            }
          />
        </Card>
      ) : null}

      {devicesQuery.isLoading ? <LoadingBlock label="Loading devices…" /> : null}
      {devicesQuery.isError ? (
        <ErrorMessage
          message={devicesQuery.error instanceof Error ? devicesQuery.error.message : "Unable to load devices"}
        />
      ) : null}

      {sites.length > 0 ? (
        <Card>
          <CardHeader
            title="Monitoring inventory"
            subtitle={`${devices.length} device(s) shown`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <Input
                    className="w-48 pl-8"
                    placeholder="Search devices…"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </div>
                <Select
                  className="w-40"
                  value={siteFilter}
                  onChange={(event) => setSiteFilter(event.target.value)}
                >
                  <option value="">All sites</option>
                  {sites.map((site) => (
                    <option key={site.id} value={site.id}>
                      {site.name}
                    </option>
                  ))}
                </Select>
                <Select
                  className="w-36"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value)}
                >
                  <option value="">Any status</option>
                  <option value="online">Online</option>
                  <option value="offline">Offline</option>
                  <option value="pending">Pending</option>
                </Select>
              </div>
            }
          />

          {admin && selected.size > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-panel2/40 px-5 py-2.5">
              <span className="text-xs text-slate-400">{selected.size} selected</span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" disabled={polling} onClick={() => setSelected(new Set())}>
                  Clear
                </Button>
                <Button size="sm" variant="primary" loading={polling} onClick={pollSelected}>
                  <RefreshCw className="h-3.5 w-3.5" /> Poll selected ({selected.size})
                </Button>
              </div>
            </div>
          ) : null}
          {pollNotice ? (
            <div className="px-5 pt-3">
              {pollNotice.ok ? (
                <SuccessMessage message={pollNotice.message} />
              ) : (
                <ErrorMessage message={pollNotice.message} />
              )}
            </div>
          ) : null}

          {devices.length ? (
            <div className="overflow-x-auto">
              <table className="table-base">
                <thead>
                  <tr>
                    {admin ? (
                      <th className="w-8">
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 accent-accent"
                          checked={allSelected}
                          onChange={toggleAll}
                          aria-label="Select all devices"
                        />
                      </th>
                    ) : null}
                    <th>Device</th>
                    <th>Site</th>
                    <th>Status</th>
                    <th>Protocol</th>
                    <th>CPU</th>
                    <th>Memory</th>
                    <th>Uptime</th>
                    <th>Alerts</th>
                    <th>Last poll</th>
                    <th />
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {devices.map((device) => (
                    <tr key={device.id} className="cursor-pointer" onClick={() => navigate(`/devices/${device.id}`)}>
                      {admin ? (
                        <td>
                          <input
                            type="checkbox"
                            className="h-3.5 w-3.5 accent-accent"
                            checked={selected.has(device.id)}
                            onClick={(event) => event.stopPropagation()}
                            onChange={() => toggleSelected(device.id)}
                            aria-label={`Select ${device.name}`}
                          />
                        </td>
                      ) : null}
                      <td>
                        <p className="font-medium text-slate-200">{device.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {device.identity || "—"} · {formatAddress(device.host, device.port, device.protocol)}
                        </p>
                      </td>
                      <td className="text-xs text-slate-400">{device.site_name ?? "—"}</td>
                      <td>
                        <StatusBadge status={device.status} />
                      </td>
                      <td>
                        <Badge tone={device.protocol === "rest" ? "info" : "accent"}>
                          {device.protocol === "rest" ? "REST" : "API"}
                        </Badge>
                      </td>
                      <td>
                        <div className="flex items-center gap-2">
                          <ProgressBar
                            value={device.cpu_load}
                            tone={
                              (device.cpu_load ?? 0) >= 95 ? "danger" : (device.cpu_load ?? 0) >= 85 ? "warning" : "success"
                            }
                            className="w-14"
                          />
                          <span className="w-9 text-xs text-slate-400">{percent(device.cpu_load)}</span>
                        </div>
                      </td>
                      <td>
                        <div className="flex items-center gap-2">
                          <ProgressBar
                            value={device.memory_used_pct}
                            tone={
                              (device.memory_used_pct ?? 0) >= 97
                                ? "danger"
                                : (device.memory_used_pct ?? 0) >= 90
                                  ? "warning"
                                  : "success"
                            }
                            className="w-14"
                          />
                          <span className="w-9 text-xs text-slate-400">{percent(device.memory_used_pct)}</span>
                        </div>
                      </td>
                      <td className="text-xs text-slate-400">{formatUptime(device.uptime_seconds)}</td>
                      <td>
                        {device.open_alerts ? (
                          <Badge tone="warning">{device.open_alerts}</Badge>
                        ) : (
                          <span className="text-xs text-slate-600">0</span>
                        )}
                      </td>
                      <td className="text-xs text-slate-400">{formatAgo(device.last_polled_at)}</td>
                      <td>
                        <Link
                          to={`/devices/${device.id}/dashboard`}
                          title="Open router dashboard"
                          onClick={(event) => event.stopPropagation()}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition hover:bg-panel2 hover:text-slate-200"
                        >
                          <LayoutDashboard className="h-4 w-4" />
                        </Link>
                      </td>
                      <td>
                        <ArrowUpRight className="h-4 w-4 text-slate-600" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              icon={Router}
              title={search || siteFilter || statusFilter ? "No devices match these filters" : "No devices yet"}
              description={
                search || siteFilter || statusFilter
                  ? "Adjust the search or filters, or add another router."
                  : "Add a MikroTik router with its management IP and API credentials to start polling."
              }
              action={
                canEdit ? (
                  <Button onClick={() => setFormOpen(true)}>
                    <Plus className="h-4 w-4" /> Add device
                  </Button>
                ) : undefined
              }
            />
          )}
        </Card>
      ) : null}

      <DeviceFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        sites={sites}
        onSaved={(device: Device) => navigate(`/devices/${device.id}`)}
      />
    </div>
  );
}
