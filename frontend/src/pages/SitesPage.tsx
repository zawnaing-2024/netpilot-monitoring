import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, MapPin, Network, Pencil, Plus, Router, Trash2, TriangleAlert } from "lucide-react";
import { api, ApiError, isAdmin, type Site } from "../lib/api";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorMessage,
  Field,
  Input,
  LoadingBlock,
  Modal,
  PageHeader,
  Textarea,
} from "../components/ui";

type SiteForm = { name: string; code: string; location: string; description: string };
const emptyForm: SiteForm = { name: "", code: "", location: "", description: "" };

export default function SitesPage() {
  const queryClient = useQueryClient();
  const canEdit = isAdmin();
  const sitesQuery = useQuery({ queryKey: ["sites"], queryFn: api.sites.list, refetchInterval: 30000 });

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Site | null>(null);
  const [form, setForm] = useState<SiteForm>(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Site | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (site: Site) => {
    setEditing(site);
    setForm({ name: site.name, code: site.code, location: site.location, description: site.description });
    setFormError(null);
    setFormOpen(true);
  };

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["sites"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const saveMutation = useMutation({
    mutationFn: () => (editing ? api.sites.update(editing.id, form) : api.sites.create(form)),
    onSuccess: () => {
      invalidate();
      setFormOpen(false);
    },
    onError: (err) =>
      setFormError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Save failed"),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.sites.remove(id),
    onSuccess: () => {
      invalidate();
      setDeleteTarget(null);
      setDeleteError(null);
    },
    onError: (err) =>
      setDeleteError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Delete failed"),
  });

  const sites = sitesQuery.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Multi-site management"
        title="Sites"
        description="Group routers by branch, customer or data center. Sites roll up health and alerts across their devices."
        actions={
          canEdit ? (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" /> New site
            </Button>
          ) : undefined
        }
      />

      {sitesQuery.isLoading ? <LoadingBlock /> : null}
      {sitesQuery.isError ? (
        <ErrorMessage message={sitesQuery.error instanceof Error ? sitesQuery.error.message : "Unable to load sites"} />
      ) : null}

      {!sitesQuery.isLoading && !sitesQuery.isError && sites.length === 0 ? (
        <Card>
          <EmptyState
            icon={Building2}
            title="Create your first site"
            description="A site represents a physical location or customer network. Devices, alerts and AI diagnoses are scoped to sites."
            action={
              canEdit ? (
                <Button onClick={openCreate}>
                  <Plus className="h-4 w-4" /> New site
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {sites.map((site) => (          <Card key={site.id} className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="rounded-md border border-line bg-panel2 p-2 text-accent">
                  <Building2 className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">{site.name}</h3>
                  <p className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500">
                    <MapPin className="h-3 w-3" /> {site.location || "No location set"}
                  </p>
                </div>
              </div>
              {site.code ? <Badge tone="muted">{site.code}</Badge> : null}
            </div>

            {site.description ? <p className="mt-3 line-clamp-2 text-xs text-slate-500">{site.description}</p> : null}

            <div className="mt-4 grid grid-cols-3 gap-2 rounded-md border border-line/60 bg-panel2/40 p-3">
              <div>
                <p className="text-[10px] uppercase tracking-wide text-slate-600">Devices</p>
                <p className="mt-0.5 font-mono text-sm text-slate-200">{site.device_count}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wide text-slate-600">Online</p>
                <p className="mt-0.5 font-mono text-sm text-emerald-300">{site.online_count}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wide text-slate-600">Alerts</p>
                <p className={`mt-0.5 font-mono text-sm ${site.open_alerts ? "text-amber-300" : "text-slate-300"}`}>
                  {site.open_alerts}
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between">
              <div className="flex items-center gap-4">
                <Link
                  to={`/sites/${site.id}/topology`}
                  className="inline-flex items-center gap-1.5 text-xs text-slate-500 transition hover:text-accent"
                >
                  <Network className="h-3.5 w-3.5" /> Topology
                </Link>
                <Link
                  to="/devices"
                  className="inline-flex items-center gap-1.5 text-xs text-slate-500 transition hover:text-accent"
                >
                  <Router className="h-3.5 w-3.5" /> {site.device_count ? "Devices" : "No devices yet"}
                </Link>
              </div>
              <div className="flex gap-1.5">
                {canEdit ? (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => openEdit(site)}>
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-300/80 hover:text-rose-200"
                      onClick={() => {
                        setDeleteTarget(site);
                        setDeleteError(null);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          </Card>
        ))}
        {sites.length && canEdit ? (
          <button
            onClick={openCreate}
            className="flex min-h-[200px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-700/70 bg-transparent p-5 text-slate-500 transition hover:border-accent/40 hover:bg-panel hover:text-accent"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-md border border-dashed border-current">
              <Plus className="h-4 w-4" />
            </span>
            <span className="text-xs font-medium">Add another site</span>
            <span className="text-[11px] text-slate-600">Branch, customer or data center</span>
          </button>
        ) : null}
      </div>

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `Edit ${editing.name}` : "New site"}
        description="Sites keep multi-branch and multi-tenant networks organized."
        footer={
          <>
            <Button variant="ghost" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => saveMutation.mutate()} loading={saveMutation.isPending} disabled={!form.name.trim()}>
              {editing ? "Save changes" : "Create site"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {formError ? <ErrorMessage message={formError} /> : null}
          <Field label="Site name" htmlFor="site-name">
            <Input
              id="site-name"
              placeholder="Head Office — Yangon"
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Short code" hint="Optional, e.g. HQ-YGN">
              <Input value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value })} />
            </Field>
            <Field label="Location">
              <Input
                placeholder="Yangon, Myanmar"
                value={form.location}
                onChange={(event) => setForm({ ...form, location: event.target.value })}
              />
            </Field>
          </div>
          <Field label="Description">
            <Textarea
              placeholder="Branch office with 2 ISP uplinks and 40 users."
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title={`Delete ${deleteTarget?.name ?? "site"}?`}
        description="This also deletes every device, metric history, alert and change proposal in this site. This cannot be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deleteMutation.isPending}
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
            >
              <Trash2 className="h-4 w-4" /> Delete site
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {deleteError ? <ErrorMessage message={deleteError} /> : null}
          <div className="flex items-start gap-2 rounded-md border border-rose-500/20 bg-rose-500/[0.06] px-3.5 py-3 text-xs text-rose-200/90">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {deleteTarget?.device_count ?? 0} device(s) and {deleteTarget?.open_alerts ?? 0} open alert(s) will be
              removed.
            </span>
          </div>
        </div>
      </Modal>
    </div>
  );
}
