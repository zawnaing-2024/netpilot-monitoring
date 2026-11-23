import { useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, Lock, Network, Search, ShieldCheck, User } from "lucide-react";
import { api, clearSession, getToken, landingPath } from "../lib/api";
import { Button, ErrorMessage, Field, Input } from "../components/ui";

function BrandMark({ size = "h-9 w-9" }: { size?: string }) {
  return (
    <div className={`flex ${size} items-center justify-center rounded-md bg-primary`}>
      <svg viewBox="0 0 32 32" className="h-5 w-5" fill="none">
        <path d="M6 10h20L16 26 6 10Z" stroke="#ffffff" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="16" cy="26" r="2.4" fill="#ffffff" />
        <circle cx="6" cy="10" r="1.8" fill="#7da2ff" />
        <circle cx="26" cy="10" r="1.8" fill="#7da2ff" />
      </svg>
    </div>
  );
}

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (getToken()) return <Navigate to={landingPath()} replace />;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await api.login(username.trim(), password);
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from && from !== "/login" ? from : landingPath(), { replace: true });
    } catch (err) {
      clearSession();
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-panel">
      <div className="hidden flex-1 flex-col justify-between border-r border-line bg-panel2 px-12 py-10 lg:flex">
        <div className="flex items-center gap-2.5">
          <BrandMark />
          <div>
            <p className="text-sm font-semibold text-slate-100">NetPilot AI</p>
            <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-slate-500">Network operations</p>
          </div>
        </div>

        <div className="max-w-lg">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">RouterOS operations</p>
          <h1 className="mt-3 text-3xl font-semibold leading-tight tracking-tight text-slate-100">
            Network operations,
            <br />
            without the noise.
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-slate-500">
            One console for MikroTik health, site status, alerts and change control. Polling stays on your server;
            telemetry never leaves your deployment.
          </p>
          <div className="mt-8 divide-y divide-line border-y border-line">
            {[
              { icon: Network, title: "RouterOS monitoring", text: "REST or native API polling for resources, interfaces and logs." },
              { icon: Search, title: "Evidence-based diagnosis", text: "Findings and ranked causes built from stored telemetry." },
              { icon: ShieldCheck, title: "Approved changes only", text: "Every router change is reviewed before it can be applied." },
            ].map((item) => (
              <div key={item.title} className="flex gap-3 py-3.5">
                <item.icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                <div>
                  <p className="text-xs font-semibold text-slate-200">{item.title}</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">{item.text}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <p className="text-[11px] text-slate-600">
          Built for ISPs, MSPs and multi-site operators in Southeast Asia
        </p>
      </div>

      <div className="flex w-full items-center justify-center px-5 py-10 lg:w-[480px]">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <BrandMark />
            <div>
              <p className="text-sm font-semibold text-slate-100">NetPilot AI</p>
              <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-slate-500">Network operations</p>
            </div>
          </div>

          <h2 className="text-xl font-semibold text-slate-100">Sign in</h2>
          <p className="mt-1 text-xs text-slate-500">Use the operator account configured on this server.</p>

          <form onSubmit={submit} className="mt-6 space-y-4">
            {error ? <ErrorMessage message={error} /> : null}
            <Field label="Username" htmlFor="username">
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <Input
                  id="username"
                  className="pl-9"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  autoComplete="username"
                  autoFocus
                />
              </div>
            </Field>
            <Field label="Password" htmlFor="password">
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <Input
                  id="password"
                  className="pl-9"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                  placeholder="••••••••"
                />
              </div>
            </Field>
            <Button type="submit" variant="primary" className="w-full" loading={loading} disabled={!password}>
              Sign in
              <ArrowRight className="h-4 w-4" />
            </Button>
          </form>

          <div className="mt-5 rounded-md border border-line bg-panel2 px-3.5 py-3 text-[11px] leading-relaxed text-slate-500">
            First run? The seeded account is <span className="font-mono text-slate-300">admin</span> /{" "}
            <span className="font-mono text-slate-300">admin123</span>. Set <span className="font-mono text-slate-300">ADMIN_PASSWORD</span>{" "}
            before exposing this server.
          </div>
        </div>
      </div>
    </div>
  );
}
