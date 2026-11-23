import { useQuery } from "@tanstack/react-query";
import { api, getStoredUser, type PermissionId, type Permissions } from "./api";

export const PERMISSION_IDS: PermissionId[] = [
  "dashboard",
  "noc",
  "sites",
  "devices",
  "upstream",
  "alerts",
  "incidents",
  "maintenance",
  "troubleshoot",
  "reports",
  "devices_manage",
  "noc_board_manage",
  "settings",
  "settings_manage",
  "alerts_manage",
];

export const PERMISSION_LABELS: Record<PermissionId, string> = {
  dashboard: "View the main Dashboard overview",
  noc: "View the NOC board and graphs",
  sites: "View sites",
  devices: "View devices, router dashboards and history",
  upstream: "View upstream health",
  alerts: "View the alert feed",
  incidents: "View incidents and timelines",
  maintenance: "View maintenance windows",
  troubleshoot: "Use Troubleshoot diagnostics",
  reports: "View and download reports",
  devices_manage: "Add and edit devices (no delete, polling, backups or upstream config)",
  noc_board_manage: "Add, reorder and remove NOC board graphs",
  settings: "View settings and the permission matrix (read-only)",
  settings_manage: "Change thresholds, alerting behavior, fiber optics and notification channels",
  alerts_manage: "Acknowledge and resolve alerts",
};

export const ALL_PERMISSIONS: Permissions = PERMISSION_IDS.reduce(
  (acc, id) => ({ ...acc, [id]: true }),
  {} as Permissions
);

export function defaultPermissions(role?: string): Permissions {
  const base = { ...ALL_PERMISSIONS, dashboard: false, settings_manage: false };
  if (role === "networkadmin") {
    return { ...base, settings: true, settings_manage: true, alerts_manage: false };
  }
  if (role === "viewer") {
    return {
      ...base,
      devices_manage: false,
      noc_board_manage: false,
      settings: false,
      alerts_manage: false,
    };
  }
  return { ...base, devices_manage: false, noc_board_manage: false };
}

const PATH_ORDER: [PermissionId, string][] = [
  ["dashboard", "/"],
  ["noc", "/noc"],
  ["sites", "/sites"],
  ["devices", "/devices"],
  ["upstream", "/upstream"],
  ["alerts", "/alerts"],
  ["incidents", "/incidents"],
  ["maintenance", "/maintenance"],
  ["troubleshoot", "/troubleshoot"],
  ["reports", "/reports"],
];

export function firstAllowedPath(permissions: Permissions): string {
  const match = PATH_ORDER.find(([id]) => permissions[id]);
  return match ? match[1] : "/no-access";
}

export function usePermissions() {
  const role = getStoredUser()?.role;
  const admin = role === "admin";
  const query = useQuery({
    queryKey: ["permissions", role],
    queryFn: api.permissions,
    staleTime: 60000,
    enabled: !admin && Boolean(role),
  });
  const raw = admin ? ALL_PERMISSIONS : query.data?.permissions ?? defaultPermissions(role);
  const permissions = { ...raw, settings: raw.settings || raw.settings_manage };
  return { permissions, ready: admin || !query.isLoading };
}
