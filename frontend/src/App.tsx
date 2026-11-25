import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import Layout from "./components/Layout";
import { Card, LoadingBlock } from "./components/ui";
import { getToken, isAdmin, type PermissionId } from "./lib/api";
import { firstAllowedPath, usePermissions } from "./lib/permissions";
import LoginPage from "./pages/LoginPage";
import DashboardPage from "./pages/DashboardPage";
import SitesPage from "./pages/SitesPage";
import SiteTopologyPage from "./pages/SiteTopologyPage";
import DevicesPage from "./pages/DevicesPage";
import DeviceDetailPage from "./pages/DeviceDetailPage";
import DeviceDashboardPage from "./pages/DeviceDashboardPage";
import DeviceLogsPage from "./pages/DeviceLogsPage";
import UpstreamPage from "./pages/UpstreamPage";
import AlertsPage from "./pages/AlertsPage";
import NocPage from "./pages/NocPage";
import IncidentsPage from "./pages/IncidentsPage";
import IncidentDetailPage from "./pages/IncidentDetailPage";
import MaintenancePage from "./pages/MaintenancePage";
import ReportsPage from "./pages/ReportsPage";
import TroubleshootPage from "./pages/TroubleshootPage";
import AutomationPage from "./pages/AutomationPage";
import SettingsPage from "./pages/SettingsPage";

function Protected({ children }: { children: ReactNode }) {
  const location = useLocation();
  if (!getToken()) return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  return <>{children}</>;
}

function AdminOnly({ children }: { children: ReactNode }) {
  if (!isAdmin()) return <Navigate to="/noc" replace />;
  return <>{children}</>;
}

function RequirePerm({ permission, children }: { permission: PermissionId; children: ReactNode }) {
  const { permissions, ready } = usePermissions();
  if (!ready) return <LoadingBlock label="Checking access…" />;
  if (!permissions[permission]) return <Navigate to={firstAllowedPath(permissions)} replace />;
  return <>{children}</>;
}

function HomeRoute() {
  const { permissions, ready } = usePermissions();
  if (!ready) return <LoadingBlock label="Checking access…" />;
  return permissions.dashboard ? <DashboardPage /> : <Navigate to={firstAllowedPath(permissions)} replace />;
}

function FallbackRoute() {
  const { permissions, ready } = usePermissions();
  if (!ready) return <LoadingBlock label="Checking access…" />;
  return <Navigate to={firstAllowedPath(permissions)} replace />;
}

function NoAccessPage() {
  return (
    <Card className="mx-auto max-w-lg p-8 text-center">
      <p className="text-sm font-semibold text-slate-200">No pages are enabled for your role</p>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">
        A super admin has not granted your role access to any page. Ask them to update the permission matrix in
        Settings → Users and permissions.
      </p>
    </Card>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <Protected>
            <Layout />
          </Protected>
        }
      >
        <Route index element={<HomeRoute />} />
        <Route path="/noc" element={<RequirePerm permission="noc"><NocPage /></RequirePerm>} />
        <Route path="/sites" element={<RequirePerm permission="sites"><SitesPage /></RequirePerm>} />
        <Route path="/sites/:id/topology" element={<RequirePerm permission="sites"><SiteTopologyPage /></RequirePerm>} />
        <Route path="/devices" element={<RequirePerm permission="devices"><DevicesPage /></RequirePerm>} />
        <Route path="/devices/:id/dashboard" element={<RequirePerm permission="devices"><DeviceDashboardPage /></RequirePerm>} />
        <Route path="/devices/:id/logs" element={<RequirePerm permission="devices"><DeviceLogsPage /></RequirePerm>} />
        <Route path="/devices/:id" element={<RequirePerm permission="devices"><DeviceDetailPage /></RequirePerm>} />
        <Route path="/upstream" element={<RequirePerm permission="upstream"><UpstreamPage /></RequirePerm>} />
        <Route path="/alerts" element={<RequirePerm permission="alerts"><AlertsPage /></RequirePerm>} />
        <Route path="/incidents" element={<RequirePerm permission="incidents"><IncidentsPage /></RequirePerm>} />
        <Route path="/incidents/:id" element={<RequirePerm permission="incidents"><IncidentDetailPage /></RequirePerm>} />
        <Route path="/maintenance" element={<RequirePerm permission="maintenance"><MaintenancePage /></RequirePerm>} />
        <Route path="/reports" element={<RequirePerm permission="reports"><ReportsPage /></RequirePerm>} />
        <Route path="/troubleshoot" element={<RequirePerm permission="troubleshoot"><TroubleshootPage /></RequirePerm>} />
        <Route path="/automation" element={<AdminOnly><AutomationPage /></AdminOnly>} />
        <Route path="/settings" element={<RequirePerm permission="settings"><SettingsPage /></RequirePerm>} />
        <Route path="/no-access" element={<NoAccessPage />} />
        <Route path="*" element={<FallbackRoute />} />
      </Route>
    </Routes>
  );
}
