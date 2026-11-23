import clsx from "clsx";
import { Link, type LinkProps } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={clsx("panel", className)}>{children}</section>;
}

export function CardHeader({
  title,
  subtitle,
  actions,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx("flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-3.5", className)}>
      <div>
        <h2 className="text-sm font-semibold text-slate-100">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
      </div>
      {actions}
    </div>
  );
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "subtle";
type ButtonSize = "sm" | "md";

const buttonVariants: Record<ButtonVariant, string> = {
  primary: "bg-primary text-[#ffffff] font-medium hover:bg-[#1f2430]",
  secondary: "border border-line bg-panel text-slate-200 hover:bg-panel2",
  ghost: "text-slate-400 hover:bg-white/[0.05] hover:text-slate-100",
  danger: "border border-rose-500/30 bg-rose-500/[0.06] text-rose-300 hover:bg-rose-500/10",
  subtle: "bg-panel2 text-slate-300 hover:bg-white/[0.06]",
};

export function Button({
  variant = "secondary",
  size = "md",
  loading,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}) {
  return (
    <button
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-md transition disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" ? "px-2.5 py-1.5 text-xs" : "px-3.5 py-2 text-sm",
        buttonVariants[variant],
        className
      )}
      disabled={loading || props.disabled}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
      {children}
    </button>
  );
}

export function LinkButton({
  variant = "secondary",
  size = "md",
  className,
  children,
  ...props
}: LinkProps & { variant?: ButtonVariant; size?: ButtonSize; children: ReactNode }) {
  return (
    <Link
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-md transition",
        size === "sm" ? "px-2.5 py-1.5 text-xs" : "px-3.5 py-2 text-sm",
        buttonVariants[variant],
        className
      )}
      {...props}
    >
      {children}
    </Link>
  );
}

export function IconButton({
  label,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      aria-label={label}
      title={label}
      className={clsx(
        "inline-flex h-9 w-9 items-center justify-center rounded-md border border-line bg-panel text-slate-400 transition hover:bg-panel2 hover:text-slate-100 disabled:opacity-50",
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export type Tone = "success" | "warning" | "danger" | "info" | "muted" | "accent";

const badgeTones: Record<Tone, string> = {
  success: "border-emerald-500/25 bg-emerald-500/10 text-emerald-300",
  warning: "border-amber-500/25 bg-amber-500/10 text-amber-300",
  danger: "border-rose-500/25 bg-rose-500/10 text-rose-300",
  info: "border-accent/25 bg-accent/[0.07] text-accent",
  muted: "border-slate-600/40 bg-slate-500/10 text-slate-400",
  accent: "border-accent/25 bg-accent/[0.07] text-accent",
};

export function Badge({
  tone = "muted",
  dot,
  children,
  className,
}: {
  tone?: Tone;
  dot?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-medium capitalize",
        badgeTones[tone],
        className
      )}
    >
      {dot ? <span className="h-1.5 w-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { tone: Tone; label: string; pulse?: boolean }> = {
    online: { tone: "success", label: "Online", pulse: true },
    offline: { tone: "danger", label: "Offline" },
    pending: { tone: "warning", label: "Pending" },
    error: { tone: "danger", label: "Error" },
  };
  const entry = map[status] ?? { tone: "muted" as Tone, label: status };
  return (
    <Badge tone={entry.tone}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {entry.label}
    </Badge>
  );
}

export function StatusDot({ status, className }: { status: string; className?: string }) {
  const color =
    status === "online"
      ? "bg-emerald-400"
      : status === "offline"
        ? "bg-rose-400"
        : status === "pending" || status === "warning"
          ? "bg-amber-400"
          : "bg-slate-500";
  return <span className={clsx("inline-block h-2 w-2 rounded-full", color, className)} />;
}

export function SeverityBadge({ severity }: { severity: string }) {
  const tone: Tone = severity === "critical" ? "danger" : severity === "warning" ? "warning" : "info";
  return <Badge tone={tone}>{severity}</Badge>;
}

export function AlertStatusBadge({ status }: { status: string }) {
  const tone: Tone =
    status === "open"
      ? "danger"
      : status === "acknowledged"
        ? "warning"
        : status === "suppressed"
          ? "muted"
          : "success";
  return <Badge tone={tone}>{status}</Badge>;
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: string;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow ? (
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">{eyebrow}</p>
        ) : null}
        <h1 className="text-[24px] font-semibold leading-tight tracking-tight text-slate-100">{title}</h1>
        {description ? <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-slate-500">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
  className,
}: {
  label: string;
  hint?: string;
  error?: string;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <label className="label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint && !error ? <p className="mt-1 text-[11px] text-slate-500">{hint}</p> : null}
      {error ? <p className="mt-1 text-[11px] text-rose-300">{error}</p> : null}
    </div>
  );
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={clsx("input", className)} {...props} />;
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={clsx("input appearance-none", className)} {...props}>
      {children}
    </select>
  );
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={clsx("input min-h-[80px] resize-y", className)} {...props} />;
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  description?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 rounded-md border border-line bg-panel px-3.5 py-3 text-left transition hover:bg-panel2"
    >
      <span>
        <span className="block text-sm text-slate-200">{label}</span>
        {description ? <span className="mt-0.5 block text-xs text-slate-500">{description}</span> : null}
      </span>
      <span
        className={clsx(
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition",
          checked ? "bg-emerald-500" : "bg-slate-700"
        )}
      >
        <span
          className={clsx(
            "inline-block rounded-full bg-[#ffffff] shadow-sm transition",
            checked ? "translate-x-[18px]" : "translate-x-[2px]"
          )}
          style={{ height: 16, width: 16 }}
        />
      </span>
    </button>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/35 p-4 sm:p-8"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={clsx(
          "my-auto w-full animate-fade-in rounded-lg border border-line bg-panel shadow-xl",
          wide ? "max-w-3xl" : "max-w-xl"
        )}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">{title}</h2>
            {description ? <p className="mt-1 text-xs text-slate-500">{description}</p> : null}
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1.5 text-slate-500 transition hover:bg-panel2 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-panel2/60 px-5 py-3">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={clsx("h-5 w-5 animate-spin text-accent", className)} />;
}

export function LoadingBlock({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-16 text-sm text-slate-500">
      <Spinner />
      {label}
    </div>
  );
}

export function ErrorMessage({ message, className }: { message: string; className?: string }) {
  return (
    <div
      className={clsx(
        "flex items-start gap-2 rounded-md border border-rose-500/25 bg-rose-500/[0.07] px-3.5 py-2.5 text-sm text-rose-200",
        className
      )}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

export function SuccessMessage({ message, className }: { message: string; className?: string }) {
  return (
    <div
      className={clsx(
        "flex items-start gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/[0.07] px-3.5 py-2.5 text-sm text-emerald-200",
        className
      )}
    >
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

export function InfoMessage({ message, className }: { message: ReactNode; className?: string }) {
  return (
    <div
      className={clsx(
        "flex items-start gap-2 rounded-md border border-line bg-panel2 px-3.5 py-2.5 text-sm text-slate-500",
        className
      )}
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
      <div>{message}</div>
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx("flex flex-col items-center justify-center px-6 py-14 text-center", className)}>
      <div className="mb-3 rounded-md border border-line bg-panel2 p-2.5 text-slate-400">
        <Icon className="h-5 w-5" />
      </div>
      <h3 className="text-sm font-semibold text-slate-200">{title}</h3>
      {description ? <div className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">{description}</div> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "default",
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon: LucideIcon;
  tone?: "default" | "success" | "warning" | "danger" | "info";
}) {
  const tones: Record<string, string> = {
    default: "text-slate-400",
    success: "text-emerald-300",
    warning: "text-amber-300",
    danger: "text-rose-300",
    info: "text-accent",
  };
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-slate-500">{label}</p>
          <p className="mt-1.5 text-[26px] font-semibold leading-none tracking-tight text-slate-100">{value}</p>
          {hint ? <p className="mt-1.5 text-[11px] text-slate-500">{hint}</p> : null}
        </div>
        <span className={clsx("rounded-md border border-line bg-panel2 p-2", tones[tone])}>
          <Icon className="h-4 w-4" />
        </span>
      </div>
    </Card>
  );
}

export function Gauge({
  value,
  label,
  warning = 80,
  critical = 95,
  size = 132,
}: {
  value: number | null | undefined;
  label: string;
  warning?: number;
  critical?: number;
  size?: number;
}) {
  const safe = Math.max(0, Math.min(value ?? 0, 100));
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (safe / 100) * circumference;
  const color = value == null ? "#94a3b8" : safe >= critical ? "#dc2626" : safe >= warning ? "#d97706" : "#059669";
  return (
    <div className="flex flex-col items-center">
      <svg width={size} height={size} viewBox="0 0 110 110" className="-rotate-90">
        <circle cx="55" cy="55" r={radius} fill="none" stroke="#e4e7ec" strokeWidth="9" />
        <circle
          cx="55"
          cy="55"
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ transition: "stroke-dashoffset 500ms ease" }
          }
        />
      </svg>
      <div className="-mt-[76px] mb-[22px] text-center">
        <p className="text-xl font-semibold text-slate-100">{value == null ? "—" : `${safe.toFixed(0)}%`}</p>
        <p className="text-[10px] uppercase tracking-[0.1em] text-slate-500">{label}</p>
      </div>
    </div>
  );
}

export function ProgressBar({
  value,
  tone,
  className,
}: {
  value: number | null | undefined;
  tone?: "success" | "warning" | "danger" | "accent";
  className?: string;
}) {
  const safe = Math.max(0, Math.min(value ?? 0, 100));
  const color =
    tone === "danger"
      ? "bg-rose-400"
      : tone === "warning"
        ? "bg-amber-400"
        : tone === "accent"
          ? "bg-accent"
          : "bg-emerald-400";
  return (
    <div className={clsx("h-1.5 w-full overflow-hidden rounded-full bg-slate-700/70", className)}>
      <div className={clsx("h-full rounded-full transition-all", color)} style={{ width: `${safe}%` }} />
    </div>
  );
}

export function Tabs({
  tabs,
  active,
  onChange,
}: {
  tabs: { id: string; label: ReactNode }[];
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-0.5 rounded-md border border-line bg-panel2 p-0.5">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          onClick={() => onChange(tab.id)}
          className={clsx(
            "rounded px-3 py-1.5 text-xs font-medium transition",
            active === tab.id ? "bg-panel text-slate-100 shadow-sm" : "text-slate-500 hover:text-slate-200"
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("animate-pulse rounded-md bg-slate-700/60", className)} />;
}

export function CodeBlock({ lines, className }: { lines: string[]; className?: string }) {
  return (
    <pre
      className={clsx(
        "overflow-x-auto rounded-md border border-line bg-panel2 p-3 font-mono text-[11.5px] leading-relaxed text-slate-300",
        className
      )}
    >
      {lines.length ? lines.map((line) => `> ${line}`).join("\n") : "// no commands"}
    </pre>
  );
}
