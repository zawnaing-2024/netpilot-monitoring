const ENABLED_KEY = "netpilot:desktop-alerts";

export type DesktopPermission = NotificationPermission | "unsupported";

export function desktopAlertsSupported() {
  return typeof window !== "undefined" && "Notification" in window;
}

export function desktopPermission(): DesktopPermission {
  if (!desktopAlertsSupported()) return "unsupported";
  return Notification.permission;
}

export function isDesktopAlertsEnabled() {
  try {
    return localStorage.getItem(ENABLED_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setDesktopAlertsEnabled(enabled: boolean) {
  try {
    localStorage.setItem(ENABLED_KEY, enabled ? "on" : "off");
  } catch {
    /* private mode or storage disabled */
  }
}

export async function requestDesktopPermission(): Promise<DesktopPermission> {
  if (!desktopAlertsSupported()) return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function showDesktopAlert(alert: { id: number; title: string; message: string; severity: string }) {
  if (!desktopAlertsSupported() || Notification.permission !== "granted" || !isDesktopAlertsEnabled()) {
    return;
  }
  try {
    const notification = new Notification(alert.title, {
      body: alert.message,
      tag: `netpilot-alert-${alert.id}`,
      icon: "/favicon.ico",
      badge: "/favicon.ico",
      requireInteraction: alert.severity === "critical",
    });
    notification.onclick = () => {
      window.focus();
      window.location.assign("/alerts");
      notification.close();
    };
  } catch {
    /* some mobile browsers only allow notifications from a service worker */
  }
}
