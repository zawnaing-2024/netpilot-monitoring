import { Field, Input } from "./ui";
import { TRAFFIC_PRESETS, type TrafficPreset } from "../lib/traffic";

export function TrafficRangePicker({
  preset,
  onPresetChange,
  customStart,
  customEnd,
  onCustomStartChange,
  onCustomEndChange,
  valid,
}: {
  preset: TrafficPreset;
  onPresetChange: (preset: TrafficPreset) => void;
  customStart: string;
  customEnd: string;
  onCustomStartChange: (value: string) => void;
  onCustomEndChange: (value: string) => void;
  valid: boolean;
}) {
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-md border border-line/70 bg-panel2/50 p-1">
          {TRAFFIC_PRESETS.map((option) => (
            <button
              key={option.key}
              onClick={() => onPresetChange(option.key)}
              className={`rounded-lg px-2.5 py-1 text-[11px] transition ${
                preset === option.key ? "bg-white/[0.08] text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        {preset === "custom" ? (
          <div className="flex items-end gap-2">
            <Field label="From">
              <Input
                type="date"
                className="py-1.5 text-xs"
                value={customStart}
                max={customEnd || undefined}
                onChange={(event) => onCustomStartChange(event.target.value)}
              />
            </Field>
            <Field label="To">
              <Input
                type="date"
                className="py-1.5 text-xs"
                value={customEnd}
                min={customStart || undefined}
                onChange={(event) => onCustomEndChange(event.target.value)}
              />
            </Field>
          </div>
        ) : null}
      </div>
      {preset === "custom" && !valid ? (
        <p className="mt-2 text-xs text-amber-300">Pick a start and end date — the end must be after the start.</p>
      ) : null}
    </>
  );
}
