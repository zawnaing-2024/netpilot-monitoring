const SOUND_KEY = "netpilot:alert-sound";

let context: AudioContext | null = null;

export function isAlertSoundEnabled() {
  try {
    return localStorage.getItem(SOUND_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setAlertSoundEnabled(enabled: boolean) {
  try {
    localStorage.setItem(SOUND_KEY, enabled ? "on" : "off");
  } catch {
    /* private mode or storage disabled */
  }
}

function ensureContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!context) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    context = new Ctor();
  }
  return context;
}

export function primeAlertSound() {
  const ctx = ensureContext();
  if (ctx && ctx.state === "suspended") void ctx.resume();
}

export type AlertSound = "critical" | "warning" | "down" | "up";

type Pattern = {
  notes: number[];
  spacing: number;
  type: OscillatorType;
  peak: number;
};

const PATTERNS: Record<AlertSound, Pattern> = {
  critical: { notes: [880, 660, 880, 660, 990], spacing: 0.22, type: "square", peak: 0.5 },
  warning: { notes: [740, 988], spacing: 0.28, type: "triangle", peak: 0.45 },
  down: { notes: [660, 494, 330], spacing: 0.26, type: "sawtooth", peak: 0.5 },
  up: { notes: [330, 494, 660], spacing: 0.2, type: "triangle", peak: 0.4 },
};

function scheduleTone(ctx: AudioContext, kind: AlertSound, at: number) {
  const pattern = PATTERNS[kind];
  pattern.notes.forEach((frequency, index) => {
    const noteAt = at + index * pattern.spacing;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = pattern.type;
    osc.frequency.setValueAtTime(frequency, noteAt);
    gain.gain.setValueAtTime(0.0001, noteAt);
    gain.gain.exponentialRampToValueAtTime(pattern.peak, noteAt + 0.02);
    gain.gain.setValueAtTime(pattern.peak, noteAt + pattern.spacing * 0.55);
    gain.gain.exponentialRampToValueAtTime(0.0001, noteAt + pattern.spacing * 0.98);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(noteAt);
    osc.stop(noteAt + pattern.spacing);
  });
}

export function playAlertSound(kind: AlertSound = "warning") {
  const ctx = ensureContext();
  if (!ctx) return;
  if (ctx.state === "suspended") void ctx.resume();
  scheduleTone(ctx, kind, ctx.currentTime + 0.02);
}

export type SequencedTone = { kind: AlertSound; delay_ms: number; duration_ms: number };

export function playAlertSequence(kinds: AlertSound[], gap = 0.32): SequencedTone[] {
  const ctx = ensureContext();
  if (!ctx) return [];
  if (ctx.state === "suspended") void ctx.resume();
  const base = ctx.currentTime;
  let at = base + 0.02;
  const timing: SequencedTone[] = [];
  for (const kind of kinds) {
    const duration = PATTERNS[kind].notes.length * PATTERNS[kind].spacing;
    scheduleTone(ctx, kind, at);
    timing.push({
      kind,
      delay_ms: Math.round((at - base) * 1000),
      duration_ms: Math.round(duration * 1000),
    });
    at += duration + gap;
  }
  return timing;
}
