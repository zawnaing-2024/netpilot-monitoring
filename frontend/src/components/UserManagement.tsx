import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, KeyRound, Minus, ShieldCheck, Trash2, UserPlus, UsersRound } from "lucide-react";
import clsx from "clsx";
import { api, ApiError, getStoredUser, isAdmin, type PermissionId, type PermissionMatrix, type UserAccount } from "../lib/api";
import { PERMISSION_IDS, PERMISSION_LABELS } from "../lib/permissions";
import { formatAgo } from "../lib/format";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorMessage,
  Field,
  Input,
  LoadingBlock,
  Modal,
  Select,
  SuccessMessage,
} from "./ui";

const ROLE_LABEL: Record<string, string> = {
  admin: "Super admin",
  operator: "Operator",
  networkadmin: "Network admin",
  viewer: "Viewer (read-only)",
};

const MATRIX_ROLES = ["operator", "networkadmin", "viewer"] as const;

function errorText(error: unknown) {
  return error instanceof ApiError ? error.detail : error instanceof Error ? error.message : "Request failed";
}

export function UserManagement() {
  const queryClient = useQueryClient();
  const me = getStoredUser();
  const admin = isAdmin();
  const usersQuery = useQuery({ queryKey: ["users"], queryFn: api.users.list, enabled: admin });
  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: api.settings.get });

  const [createOpen, setCreateOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("viewer");
  const [resetTarget, setResetTarget] = useState<UserAccount | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetEmail, setResetEmail] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<UserAccount | null>(null);
  const [draft, setDraft] = useState<PermissionMatrix | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (settingsQuery.data) setDraft(settingsQuery.data.permissions);
  }, [settingsQuery.data]);

  const savedPermissions = settingsQuery.data?.permissions;
  const permissionsDirty = Boolean(draft && savedPermissions && JSON.stringify(draft) !== JSON.stringify(savedPermissions));

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["users"] });

  const permissionsMutation = useMutation({
    mutationFn: (matrix: PermissionMatrix) => api.settings.updatePermissions(matrix),
    onSuccess: () => {
      setNotice("Permissions saved. Affected users see the change within a minute or on their next sign-in.");
      setError("");
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      void queryClient.invalidateQueries({ queryKey: ["permissions"] });
    },
    onError: (err) => setError(errorText(err)),
  });

  const togglePermission = (targetRole: (typeof MATRIX_ROLES)[number], id: PermissionId) => {
    setDraft((prev) =>
      prev ? { ...prev, [targetRole]: { ...prev[targetRole], [id]: !prev[targetRole][id] } } : prev
    );
  };

  const createMutation = useMutation({
    mutationFn: () =>
      api.users.create({ username: username.trim(), full_name: fullName.trim(), email: email.trim(), password, role }),
    onSuccess: (user) => {
      setNotice(`Created ${user.username} as ${ROLE_LABEL[user.role] ?? user.role}.`);
      setError("");
      setCreateOpen(false);
      setUsername("");
      setFullName("");
      setEmail("");
      setPassword("");
      setRole("viewer");
      void refresh();
    },
    onError: (err) => setError(errorText(err)),
  });

  const updateMutation = useMutation({
    mutationFn: (input: { id: number; body: { role?: string; password?: string; email?: string } }) =>
      api.users.update(input.id, input.body),
    onSuccess: () => {
      setError("");
      void refresh();
    },
    onError: (err) => setError(errorText(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.users.remove(id),
    onSuccess: () => {
      setNotice("User removed.");
      setError("");
      setDeleteTarget(null);
      void refresh();
    },
    onError: (err) => setError(errorText(err)),
  });

  const users = usersQuery.data ?? [];

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <UsersRound className="h-4 w-4 text-slate-400" /> {admin ? "Users and permissions" : "Permission matrix"}
          </span>
        }
        subtitle={
          admin
            ? "Super admins manage everything. Operators triage alerts; network admins manage devices, the NOC board and monitoring thresholds; viewers are read-only."
            : "Who can open which pages and perform network changes. A super admin manages this matrix."
        }
        actions={
          admin ? (
            <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
              <UserPlus className="h-3.5 w-3.5" /> Add user
            </Button>
          ) : null
        }
      />

      {error ? <ErrorMessage message={error} className="mx-5 mt-4" /> : null}
      {notice ? <SuccessMessage message={notice} className="mx-5 mt-4" /> : null}

      <div className="border-b border-line px-5 py-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">
            Permission matrix
          </p>
          <div className="flex items-center gap-2">
            {admin ? (
              <>
                {permissionsDirty ? <span className="text-[11px] text-amber-600">Unsaved changes</span> : null}
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!draft || !permissionsDirty}
                  loading={permissionsMutation.isPending}
                  onClick={() => draft && permissionsMutation.mutate(draft)}
                >
                  Save permissions
                </Button>
              </>
            ) : (
              <span className="text-[11px] text-slate-500">Read-only</span>
            )}
          </div>
        </div>
        <div className="overflow-x-auto rounded-md border border-line/60">
          <table className="table-base w-full text-[11px] [&_td]:!px-2 [&_th]:!px-2">
            <thead>
              <tr>
                <th>Capability</th>
                <th className="whitespace-nowrap text-center">Super admin</th>
                <th className="whitespace-nowrap text-center">Operator</th>
                <th className="whitespace-nowrap text-center">Network admin</th>
                <th className="whitespace-nowrap text-center">Viewer</th>
              </tr>
            </thead>
            <tbody>
              {!draft ? (
                <tr>
                  <td colSpan={5} className="py-4 text-center text-slate-500">
                    {settingsQuery.isError ? "Unable to load permissions." : "Loading permissions…"}
                  </td>
                </tr>
              ) : (
                PERMISSION_IDS.map((id) => (
                  <tr key={id}>
                    <td className="text-slate-300">{PERMISSION_LABELS[id]}</td>
                    <td className="text-center">
                      <Check className="mx-auto h-3.5 w-3.5 text-emerald-500" aria-label="always allowed" />
                    </td>
                    {MATRIX_ROLES.map((targetRole) => {
                      const allowed = draft[targetRole][id];
                      return (
                        <td key={targetRole} className="text-center">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={allowed}
                            aria-label={`${PERMISSION_LABELS[id]} for ${ROLE_LABEL[targetRole]}`}
                            title={
                              admin
                                ? allowed
                                  ? "Click to revoke"
                                  : "Click to grant"
                                : "Only a super admin can change permissions"
                            }
                            disabled={!admin || permissionsMutation.isPending}
                            onClick={() => {
                              if (admin) togglePermission(targetRole, id);
                            }}
                            className={clsx(
                              "inline-flex h-6 w-6 items-center justify-center rounded-md border transition",
                              allowed
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20"
                                : "border-line bg-panel2 text-slate-400 hover:bg-panel hover:text-slate-200",
                              (!admin || permissionsMutation.isPending) && "cursor-not-allowed opacity-60"
                            )}
                          >
                            {allowed ? <Check className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
          {admin ? (
            <>
              Super admin always has full access. Toggles control which pages each role can open and which actions it
              can take: adding and editing devices, managing NOC board graphs, changing thresholds and notification
              channels, and acknowledging or resolving alerts. Every action capability is also enforced by the API.
              Scheduled reports, backups, device deletion, change control, this matrix and user management stay
              super-admin only.
            </>
          ) : (
            <>
              Super admin always has full access. A super admin manages this matrix; your role can view it. Capabilities
              shown here also decide who can change thresholds or notification settings.
            </>
          )}
        </p>
      </div>

      {admin ? (
        <>
          {usersQuery.isLoading ? <LoadingBlock label="Loading users…" /> : null}
          {usersQuery.isError ? (
            <div className="px-5 py-4">
              <ErrorMessage message={errorText(usersQuery.error)} />
            </div>
          ) : null}

          {usersQuery.isSuccess && users.length === 0 ? (
            <EmptyState icon={UsersRound} title="No users yet" description="Create the first account to sign in." />
          ) : null}

          {users.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="table-base min-w-[540px] text-xs [&_td]:px-4 [&_th]:px-4">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Role</th>
                    <th>Last login</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((user) => {
                    const self = user.username === me?.username;
                    return (
                      <tr key={user.id}>
                        <td>
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-slate-200">{user.full_name || user.username}</span>
                            {self ? <Badge tone="info">you</Badge> : null}
                          </div>
                          <p className="font-mono text-[10px] text-slate-500">{user.username}</p>
                          {user.email ? <p className="text-[10px] text-slate-500">{user.email}</p> : null}
                        </td>
                        <td>
                          <Select
                            className="w-[190px] py-1 text-[11px]"
                            value={user.role}
                            disabled={updateMutation.isPending}
                            onChange={(event) =>
                              updateMutation.mutate({ id: user.id, body: { role: event.target.value } })
                            }
                          >
                            <option value="admin">Super admin</option>
                            <option value="operator">Operator (alerts)</option>
                            <option value="networkadmin">Network admin (devices, NOC board)</option>
                            <option value="viewer">Viewer (read-only)</option>
                          </Select>
                        </td>
                        <td className="whitespace-nowrap text-slate-400">{user.last_login_at ? formatAgo(user.last_login_at) : "never"}</td>
                        <td>
                          <div className="flex justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="secondary"
                              title="Edit account"
                              aria-label={`Edit account for ${user.username}`}
                              onClick={() => {
                                setResetTarget(user);
                                setResetPassword("");
                                setResetEmail(user.email ?? "");
                                setError("");
                              }}
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={self}
                              title={self ? "You cannot delete your own account" : "Delete user"}
                              aria-label={`Delete ${user.username}`}
                              onClick={() => {
                                setDeleteTarget(user);
                                setError("");
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      ) : null}

      <div className="flex items-start gap-1.5 border-t border-line/60 px-5 py-3 text-[11px] leading-relaxed text-slate-500">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
        Role checks are enforced by the API, not just hidden buttons. The last super admin cannot be demoted or deleted.
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Add user"
        description="Operators triage alerts. Network admins can add devices and manage the NOC board. Viewer accounts are fully read-only. Use a super admin account only for people who manage the portal."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={createMutation.isPending}
              disabled={!username.trim() || password.length < 8}
              onClick={() => createMutation.mutate()}
            >
              <UserPlus className="h-4 w-4" /> Create user
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Username">
              <Input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="off" />
            </Field>
            <Field label="Full name">
              <Input value={fullName} onChange={(event) => setFullName(event.target.value)} />
            </Field>
            <Field label="Email" hint="Optional. Used for alert emails when “Email every portal user” is on.">
              <Input
                type="email"
                autoComplete="off"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
            <Field label="Password" hint="At least 8 characters.">
              <Input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
              />
            </Field>
            <Field label="Role">
              <Select value={role} onChange={(event) => setRole(event.target.value)}>
                <option value="viewer">Viewer (read-only)</option>
                <option value="operator">Operator (alerts)</option>
                <option value="networkadmin">Network admin (devices, NOC board)</option>
                <option value="admin">Super admin</option>
              </Select>
            </Field>
          </div>
          {error ? <ErrorMessage message={error} /> : null}
        </div>
      </Modal>

      <Modal
        open={resetTarget != null}
        onClose={() => setResetTarget(null)}
        title={`Account for ${resetTarget?.username ?? ""}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setResetTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={updateMutation.isPending}
              disabled={
                (resetPassword.length > 0 && resetPassword.length < 8) ||
                (!resetPassword &&
                  resetEmail.trim() === ((resetTarget?.email ?? "").trim()))
              }
              onClick={() => {
                if (!resetTarget) return;
                const body: { password?: string; email?: string } = {};
                if (resetPassword.trim()) body.password = resetPassword;
                if (resetEmail.trim() !== (resetTarget.email ?? "").trim()) body.email = resetEmail.trim();
                if (!body.password && body.email === undefined) return;
                updateMutation.mutate(
                  { id: resetTarget.id, body },
                  {
                    onSuccess: () => {
                      setNotice(`Account updated for ${resetTarget.username}.`);
                      setResetTarget(null);
                    },
                  }
                );
              }}
            >
              Save account
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Email" hint="Used for alert and report emails when “Email every portal user” is on.">
            <Input
              type="email"
              autoComplete="off"
              value={resetEmail}
              onChange={(event) => setResetEmail(event.target.value)}
            />
          </Field>
          <Field label="New password" hint="Optional. At least 8 characters. Leave blank to keep the current password.">
            <Input
              type="password"
              value={resetPassword}
              onChange={(event) => setResetPassword(event.target.value)}
              autoComplete="new-password"
            />
          </Field>
          {error ? <ErrorMessage message={error} /> : null}
        </div>
      </Modal>

      <Modal
        open={deleteTarget != null}
        onClose={() => setDeleteTarget(null)}
        title={`Delete ${deleteTarget?.username ?? "user"}?`}
        description="The account loses access immediately. This cannot be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deleteMutation.isPending}
              onClick={() => {
                if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
              }}
            >
              Delete user
            </Button>
          </>
        }
      >
        {error ? <ErrorMessage message={error} /> : <p className="text-sm text-slate-400">This will remove the account permanently.</p>}
      </Modal>
    </Card>
  );
}
