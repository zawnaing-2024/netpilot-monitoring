export type TrafficPreset = "day" | "week" | "month" | "year" | "custom";

export const TRAFFIC_PRESETS: { key: TrafficPreset; label: string }[] = [
  { key: "day", label: "24 h" },
  { key: "week", label: "7 d" },
  { key: "month", label: "30 d" },
  { key: "year", label: "1 y" },
  { key: "custom", label: "Custom" },
];

export const TRAFFIC_RANGE_LABELS: Record<TrafficPreset, string> = {
  day: "Last 24 hours",
  week: "Last 7 days",
  month: "Last 30 days",
  year: "Last 12 months",
  custom: "Custom date range",
};

export function trafficWindow(preset: TrafficPreset, customStart: string, customEnd: string) {
  const end = new Date();
  const start = new Date(end);
  if (preset === "day") {
    start.setDate(start.getDate() - 1);
  } else if (preset === "week") {
    start.setDate(start.getDate() - 7);
  } else if (preset === "month") {
    start.setDate(start.getDate() - 30);
  } else if (preset === "year") {
    start.setDate(start.getDate() - 365);
  } else {
    if (!customStart || !customEnd) return null;
    const from = new Date(`${customStart}T00:00:00`);
    const to = new Date(`${customEnd}T23:59:59`);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) return null;
    return { start: from.toISOString(), end: to.toISOString() };
  }
  return { start: start.toISOString(), end: end.toISOString() };
}

export function bucketLabel(seconds: number) {
  if (seconds <= 300) return "5-minute buckets";
  if (seconds <= 1800) return "30-minute buckets";
  if (seconds <= 3600) return "hourly buckets";
  if (seconds <= 21600) return "6-hour buckets";
  return "daily buckets";
}
