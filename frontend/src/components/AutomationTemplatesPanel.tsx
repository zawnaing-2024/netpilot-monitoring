import { FileCode2, Pencil, Play, Plus, Trash2 } from "lucide-react";
import type { AutomationTemplate } from "../lib/api";
import { formatDateTime } from "../lib/format";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorMessage, LoadingBlock } from "./ui";

export default function AutomationTemplatesPanel({
  templates,
  loading,
  error,
  onCreate,
  onEdit,
  onUse,
  onDelete,
}: {
  templates: AutomationTemplate[];
  loading: boolean;
  error: boolean;
  onCreate: () => void;
  onEdit: (template: AutomationTemplate) => void;
  onUse: (template: AutomationTemplate) => void;
  onDelete: (template: AutomationTemplate) => void;
}) {
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <FileCode2 className="h-4 w-4 text-slate-400" /> Configuration templates
          </span>
        }
        subtitle="Reusable RouterOS scripts with optional {{variables}}. Using one creates a pending proposal."
        actions={
          <Button size="sm" variant="secondary" onClick={onCreate}>
            <Plus className="h-3.5 w-3.5" /> New template
          </Button>
        }
      />
      {loading ? <LoadingBlock label="Loading templates…" /> : null}
      {error ? (
        <div className="p-5">
          <ErrorMessage message="Could not load configuration templates." />
        </div>
      ) : null}
      {!loading && !error && !templates.length ? (
        <EmptyState
          icon={FileCode2}
          title="No templates yet"
          description="Save a script you use often — VLANs, NAT rules, DHCP — then generate a proposal from it and fill in the values."
          action={
            <Button onClick={onCreate}>
              <Plus className="h-4 w-4" /> Create a template
            </Button>
          }
        />
      ) : null}
      {!loading && !error && templates.length ? (
        <div className="grid gap-3 px-5 py-5 md:grid-cols-2 xl:grid-cols-3">
          {templates.map((template) => (
            <div
              key={template.id}
              className="flex flex-col rounded-md border border-line bg-panel2/40 p-4 transition hover:border-accent/30"
            >
              <p className="text-sm font-semibold text-slate-100">{template.name}</p>
              <p className="mt-1 line-clamp-2 flex-1 text-xs leading-relaxed text-slate-400">
                {template.description || "No description"}
              </p>
              <div className="mt-3 flex flex-wrap gap-1">
                {template.variables.length ? (
                  template.variables.map((name) => (
                    <Badge key={name} tone="info" className="normal-case font-mono">{`{{${name}}}`}</Badge>
                  ))
                ) : (
                  <Badge tone="muted">no variables</Badge>
                )}
              </div>
              <p className="mt-3 text-[11px] text-slate-600">Updated {formatDateTime(template.updated_at)}</p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <Button size="sm" onClick={() => onUse(template)}>
                  <Play className="h-3.5 w-3.5" /> Use
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onEdit(template)}>
                  <Pencil className="h-3.5 w-3.5" /> Edit
                </Button>
                <Button size="sm" variant="danger" onClick={() => onDelete(template)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </Card>
  );
}
