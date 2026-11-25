import { useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import clsx from "clsx";
import {
  Activity,
  Bell,
  BellOff,
  BellRing,
  Building2,
  CalendarClock,
  ChevronRight,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  Radar,
  Router,
  Search,
  Settings,
  Siren,
  Volume2,
  VolumeX,
  Workflow,
  X,
  type LucideIcon,
} from "lucide-react";
import AlertNotifier from "./AlertNotifier";
import { isAlertSoundEnabled, playAlertSound, primeAlertSound, setAlertSoundEnabled } from "../lib/alertSound";
import {
  desktopAlertsSupported,
  desktopPermission as getDesktopPermission,
  isDesktopAlertsEnabled,
  requestDesktopPermission,
  setDesktopAlertsEnabled,
  type DesktopPermission,
} from "../lib/desktopAlerts";
import { clearSession, getStoredUser, isAdmin, type PermissionId } from "../lib/api";
import { firstAllowedPath, usePermissions } from "../lib/permissions";
import { initials } from "../lib/format";

type NavItem = { to: string; label: string; icon: LucideIcon; end?: boolean; permission?: PermissionId };

const groups: { label: string; items: NavItem[] }[] = [
  {
    label: "Overview",
    items: [
      { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true, permission: "dashboard" },
      { to: "/noc", label: "NOC board", icon: Radar, permission: "noc" },
    ],
  },
  {
    label: "Network",
    items: [
      { to: "/sites", label: "Sites", icon: Building2, permission: "sites" },
      { to: "/devices", label: "Devices", icon: Router, permission: "devices" },
      { to: "/upstream", label: "Upstream health", icon: Activity, permission: "upstream" },
    ],
  },
  {
    label: "Operations",
    items: [
      { to: "/alerts", label: "Alerts", icon: BellRing, permission: "alerts" },
      { to: "/incidents", label: "Incidents", icon: Siren, permission: "incidents" },
      { to: "/maintenance", label: "Maintenance", icon: CalendarClock, permission: "maintenance" },
    ],
  },
  {
    label: "Intelligence",
    items: [
      { to: "/troubleshoot", label: "Troubleshoot", icon: Search, permission: "troubleshoot" },
      { to: "/reports", label: "Reports", icon: FileText, permission: "reports" },
    ],
  },
  { label: "Automation", items: [{ to: "/automation", label: "Change control", icon: Workflow }] },
];

function BrandMark() {
  return (
    <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary">
      <svg viewBox="0 0 32 32" className="h-5 w-5" fill="none">
        <path d="M6 10h20L16 26 6 10Z" stroke="#ffffff" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="16" cy="26" r="2.4" fill="#ffffff" />
        <circle cx="6" cy="10" r="1.8" fill="#7da2ff" />
        <circle cx="26" cy="10" r="1.8" fill="#7da2ff" />
      </svg>
    </div>
  );
}

function titleFor(pathname: string): string {
  if (pathname === "/") return "Dashboard";
  if (pathname.endsWith("/dashboard") && pathname.startsWith("/devices/")) return "Router dashboard";
  if (pathname.startsWith("/devices/")) return "Device detail";
  if (pathname.startsWith("/incidents/")) return "Incident detail";
  if (pathname.startsWith("/sites/") && pathname.endsWith("/topology")) return "Site topology";
  const map: Record<string, string> = {
    "/noc": "NOC board",
    "/sites": "Sites",
    "/devices": "Devices",
    "/upstream": "Upstream health",
    "/alerts": "Alerts",
    "/incidents": "Incidents",
    "/maintenance": "Maintenance",
    "/reports": "Reports",
    "/troubleshoot": "Troubleshoot",
    "/automation": "Change control",
    "/settings": "Settings",
  };
  return map[pathname] ?? "NetPilot";
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const admin = isAdmin();
  const { permissions } = usePermissions();
  const visibleGroups = groups
    .filter((group) => admin || group.label !== "Automation")
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.permission || permissions[item.permission]),
    }))
    .filter((group) => group.items.length > 0);
  return (
    <div className="flex h-full flex-col">
      <Link
        to={admin ? "/" : firstAllowedPath(permissions)}
        onClick={onNavigate}
        className="flex items-center gap-2.5 border-b border-line px-4 pb-4 pt-4"
      >
        <BrandMark />
        <div>
          <p className="text-sm font-semibold tracking-tight text-slate-100">NetPilot AI</p>
          <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-slate-500">Network operations</p>
        </div>
      </Link>

      <nav className="flex-1 space-y-4 overflow-y-auto px-2.5 pb-4 pt-3">
        {visibleGroups.map((group) => (
          <div key={group.label}>
            <p className="mb-1 px-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-600">
              {group.label}
            </p>
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    clsx(
                      "group flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition",
                      isActive
                        ? "bg-accent/[0.07] text-accent shadow-[inset_2px_0_0_#1d4ed8]"
                        : "text-slate-400 hover:bg-panel2 hover:text-slate-200"
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <item.icon className={clsx("h-4 w-4", isActive ? "text-accent" : "text-slate-500 group-hover:text-slate-300")} />
                      <span className="flex-1">{item.label}</span>
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>

      <div className="space-y-0.5 border-t border-line px-2.5 py-2.5">
        {permissions.settings ? (
          <NavLink
            to="/settings"
            onClick={onNavigate}
            className={({ isActive }) =>
              clsx(
                "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition",
                isActive ? "bg-accent/[0.07] text-accent shadow-[inset_2px_0_0_#1d4ed8]" : "text-slate-400 hover:bg-panel2 hover:text-slate-200"
              )
            }
          >
            <Settings className="h-4 w-4 text-slate-500" />
            Settings
            {!admin ? (
              <span className="ml-auto text-[9px] uppercase tracking-wide text-slate-600">
                {permissions.settings_manage ? "edit" : "view"}
              </span>
            ) : null}
          </NavLink>
        ) : null}
        <div className="flex items-center gap-2 px-2.5 pb-0.5 pt-2 text-[10px] text-slate-600">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          v0.1.0 · self-hosted
        </div>
      </div>
    </div>
  );
}

export default function Layout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(isAlertSoundEnabled);
  const [desktopPerm, setDesktopPerm] = useState<DesktopPermission>(getDesktopPermission);
  const [desktopEnabled, setDesktopEnabledState] = useState(isDesktopAlertsEnabled);
  const location = useLocation();
  const navigate = useNavigate();
  const user = getStoredUser();

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    setAlertSoundEnabled(next);
    if (next) {
      primeAlertSound();
      playAlertSound("warning");
    }
  };

  const toggleDesktopAlerts = async () => {
    if (!desktopAlertsSupported() || desktopPerm === "denied") return;
    if (desktopPerm !== "granted") {
      const result = await requestDesktopPermission();
      setDesktopPerm(result);
      if (result === "granted") {
        setDesktopEnabledState(true);
        setDesktopAlertsEnabled(true);
      }
      return;
    }
    const next = !desktopEnabled;
    setDesktopEnabledState(next);
    setDesktopAlertsEnabled(next);
  };

  const desktopActive = desktopPerm === "granted" && desktopEnabled;
  const desktopTitle =
    desktopPerm === "unsupported"
      ? "Desktop notifications are not supported in this browser"
      : desktopPerm === "denied"
        ? "Desktop notifications are blocked in browser settings"
        : desktopPerm !== "granted"
          ? "Enable desktop notifications"
          : desktopActive
            ? "Desktop notifications on"
            : "Desktop notifications off";

  const logout = () => {
    clearSession();
    navigate("/login", { replace: true });
  };

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[236px] border-r border-line bg-panel lg:block">
        <SidebarContent />
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-[260px] animate-fade-in border-r border-line bg-panel">
            <button
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-3 rounded p-1.5 text-slate-500 hover:bg-panel2 hover:text-slate-200"
              aria-label="Close menu"
            >
              <X className="h-4 w-4" />
            </button>
            <SidebarContent onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      ) : null}

      <div className="lg:pl-[236px]">
        <header className="sticky top-0 z-20 border-b border-line bg-panel">
          <div className="mx-auto flex h-14 w-full max-w-[1480px] items-center gap-3 px-4 sm:px-6 lg:px-8">
            <button
              onClick={() => setMobileOpen(true)}
              className="rounded-md border border-line p-1.5 text-slate-400 hover:bg-panel2 hover:text-slate-100 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-slate-500 sm:inline">Console</span>
              <ChevronRight className="hidden h-3.5 w-3.5 text-slate-600 sm:inline" />
              <span className="truncate font-medium text-slate-200">{titleFor(location.pathname)}</span>
            </div>

            <div className="ml-auto flex items-center gap-2 sm:gap-3">
              <span className="hidden items-center gap-1.5 rounded-full border border-line bg-panel2 px-2.5 py-1 text-[11px] font-medium text-slate-500 sm:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Polling active
              </span>
              <Link
                to="/troubleshoot"
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-panel px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-panel2 hover:text-slate-100"
              >
                <Search className="h-3.5 w-3.5 text-slate-500" />
                <span className="hidden sm:inline">Diagnose</span>
              </Link>
              {desktopPerm !== "unsupported" ? (
                <button
                  type="button"
                  onClick={toggleDesktopAlerts}
                  aria-label={desktopTitle}
                  aria-pressed={desktopActive}
                  title={desktopTitle}
                  disabled={desktopPerm === "denied"}
                  className={clsx(
                    "rounded-md border border-line bg-panel p-1.5 transition",
                    desktopPerm === "denied"
                      ? "cursor-not-allowed text-slate-600"
                      : desktopActive
                        ? "text-slate-300 hover:bg-panel2 hover:text-slate-100"
                        : "text-amber-300/80 hover:bg-panel2 hover:text-amber-200"
                  )}
                >
                  {desktopActive ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
                </button>
              ) : null}
              <button
                type="button"
                onClick={toggleSound}
                aria-label={soundEnabled ? "Mute alert sounds" : "Unmute alert sounds"}
                aria-pressed={soundEnabled}
                title={soundEnabled ? "Alert sounds on" : "Alert sounds muted"}
                className={clsx(
                  "rounded-md border border-line bg-panel p-1.5 transition hover:bg-panel2",
                  soundEnabled ? "text-slate-300 hover:text-slate-100" : "text-rose-300/80 hover:text-rose-300"
                )}
              >
                {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              </button>
              <div className="hidden h-5 w-px bg-line sm:block" />
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-[#ffffff]">
                  {initials(user?.full_name || user?.username)}
                </span>
                <div className="hidden leading-tight sm:block">
                  <p className="text-[11px] font-medium text-slate-200">{user?.username ?? "admin"}</p>
                  <p className="text-[10px] capitalize text-slate-500">
                    {user?.role === "admin"
                      ? "Super admin"
                      : user?.role === "operator"
                        ? "Operator"
                        : user?.role === "networkadmin"
                          ? "Network admin"
                          : user?.role === "viewer"
                            ? "Read-only"
                            : user?.role ?? "admin"}
                  </p>
                </div>
                <button
                  onClick={logout}
                  aria-label="Sign out"
                  title="Sign out"
                  className="ml-1 rounded p-1.5 text-slate-500 transition hover:bg-panel2 hover:text-rose-300"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1480px] px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
          <Outlet />
        </main>
      </div>

      <AlertNotifier soundEnabled={soundEnabled} />
    </div>
  );
}
