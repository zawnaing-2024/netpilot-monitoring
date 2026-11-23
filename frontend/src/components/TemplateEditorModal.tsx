import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Save } from "lucide-react";
import { api, ApiError, type AutomationTemplate } from "../lib/api";
import { Button, ErrorMessage, Field, Input, Modal, Textarea } from "./ui";

export default function TemplateEditorModal({
  open,
  template,
  onClose,
  onSaved,
}: {
  open: boolean;
  template: AutomationTemplate | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setName(template?.name ?? "");
    setDescription(template?.description ?? "");
    setBody(template?.body ?? "");
  }, [open, template]);

  const mutation = useMutation({
    mutationFn: () => {
      const payload = { name: name.trim(), description: description.trim(), body };
      return template ? api.automation.updateTemplate(template.id, payload) : api.automation.createTemplate(payload);
    },
    onSuccess: () => {
      onSaved();
      onClose();
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.detail : err instanceof Error ? err.message : "Could not save the template"),
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={template ? `Edit ${template.name}` : "New configuration template"}
      description="Templates are reusable RouterOS commands. Use {{name}} placeholders for values that change per device."
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => mutation.mutate()} loading={mutation.isPending} disabled={!name.trim() || !body.trim()}>
            <Save className="h-4 w-4" />
            {template ? "Save template" : "Create template"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error ? <ErrorMessage message={error} /> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Template name">
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Branch VLAN setup"
              maxLength={160}
            />
          </Field>
          <Field label="Description">
            <Input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="What this template changes and when to use it"
              maxLength={2000}
            />
          </Field>
        </div>
        <Field
          label="RouterOS commands"
          hint="Placeholders look like {{parent_interface}} or {{gateway}}. Variables with 'interface' in the name become a dropdown of the selected router's interfaces; network, gateway and prefix values suggest the router's IP addresses."
        >
          <Textarea
            value={body}
            onChange={(event) => setBody(event.target.value)}
            rows={14}
            spellCheck={false}
            className="font-mono text-xs leading-relaxed"
            placeholder={"/interface vlan add name=vlan{{vlan_id}} interface=bridge vlan-id={{vlan_id}}\n/ip address add address={{address}} interface=vlan{{vlan_id}}"}
          />
        </Field>
      </div>
    </Modal>
  );
}
