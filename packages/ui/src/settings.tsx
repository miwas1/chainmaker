import { primaryTableColumns } from "@kit/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api, keys, postJson } from "./api";
import { Badge, Button, Card, cx, ErrorState, Spinner } from "./components/primitives";
import { relativeTime } from "./format";
import type { AppInfo } from "./types";

interface Member {
  id: string;
  role: string;
  user: { email: string; name: string };
}

interface Invitation {
  id: string;
  email: string;
  role: string;
  status: string;
  expiresAt: string;
}

function asList<T>(value: unknown, key: string): T[] {
  if (Array.isArray(value)) return value as T[];
  const inner = (value as Record<string, unknown> | null)?.[key];
  return Array.isArray(inner) ? (inner as T[]) : [];
}

function OrgSettings({ app }: { app: AppInfo }) {
  const qc = useQueryClient();
  const settings = (
    app as AppInfo & {
      settings?: { currency: string; timezone: string; dateOrder: string | null; locale: string };
    }
  ).settings;
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await api(
        "/settings",
        postJson(
          {
            currency: String(form.get("currency")).toUpperCase(),
            timezone: form.get("timezone"),
            dateOrder: form.get("dateOrder") || null,
          },
          "PATCH",
        ),
      );
      await qc.invalidateQueries({ queryKey: keys.app });
      setMessage({ ok: true, text: "Saved." });
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    }
  };
  return (
    <Card title="Organisation settings">
      <form
        onSubmit={submit}
        className="grid grid-cols-[160px_1fr] items-center gap-3 text-sm"
        data-testid="org-settings"
      >
        <label htmlFor="currency">Default currency</label>
        <input
          id="currency"
          name="currency"
          defaultValue={settings?.currency}
          maxLength={3}
          className="h-8 w-24 rounded border border-[var(--line)] bg-[var(--bg)] px-2 uppercase"
        />
        <label htmlFor="timezone">Time zone</label>
        <input
          id="timezone"
          name="timezone"
          defaultValue={settings?.timezone}
          className="h-8 rounded border border-[var(--line)] bg-[var(--bg)] px-2"
        />
        <label htmlFor="dateOrder">Numeric dates</label>
        <select
          id="dateOrder"
          name="dateOrder"
          defaultValue={settings?.dateOrder ?? ""}
          className="h-8 rounded border border-[var(--line)] bg-[var(--bg)] px-2"
        >
          <option value="">Ask when ambiguous (flag 03/04/2026)</option>
          <option value="dmy">Day first (31/10/2026)</option>
          <option value="mdy">Month first (10/31/2026)</option>
          <option value="ymd">Year first (2026/10/31)</option>
        </select>
        <span />
        <span className="flex items-center gap-3">
          <Button type="submit" variant="primary" size="sm">
            Save
          </Button>
          {message && (
            <span role="status" className={message.ok ? "text-[var(--good)]" : "text-[var(--bad)]"}>
              {message.text}
            </span>
          )}
        </span>
      </form>
    </Card>
  );
}

interface IntakeInfo {
  enabled: boolean;
  domain: string | null;
  address: string | null;
  localPart: string | null;
  allowlist: string[];
}

/** Owner-only: the org's intake address and the senders it accepts (Phase 7). */
function EmailIntake() {
  const qc = useQueryClient();
  const info = useQuery({ queryKey: ["intake"], queryFn: () => api<IntakeInfo>("/intake") });
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const save = useMutation({
    mutationFn: (allowlist: string[]) => api<IntakeInfo>("/intake", postJson({ allowlist }, "PUT")),
    onSuccess: (data) => {
      qc.setQueryData(["intake"], data);
      setMessage({ ok: true, text: "Saved." });
    },
    onError: (err) => setMessage({ ok: false, text: (err as Error).message }),
  });
  const rotate = useMutation({
    mutationFn: () => api<IntakeInfo>("/intake/rotate", postJson({})),
    onSuccess: (data) => qc.setQueryData(["intake"], data),
  });
  if (info.isLoading) return <Spinner />;
  if (!info.data?.enabled) return null;
  const data = info.data;
  const address = data.address ?? (data.localPart ? `${data.localPart}@<intake domain>` : null);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const text = String(new FormData(e.currentTarget).get("allowlist") ?? "");
    save.mutate(text.split(/[\s,;]+/).filter(Boolean));
  };
  return (
    <Card title="Email intake">
      <div className="flex flex-col gap-3 text-sm" data-testid="email-intake">
        <p className="text-[var(--muted)]">
          Forward orders to this address. Mail is accepted only from the senders below, and only
          when their domain passes DMARC.
        </p>
        {address ? (
          <div className="flex items-center gap-2">
            <code className="rounded bg-[var(--hover)] px-2 py-1" data-testid="intake-address">
              {address}
            </code>
            <Button size="sm" onClick={() => void navigator.clipboard?.writeText(address)}>
              Copy
            </Button>
            <Button size="sm" onClick={() => rotate.mutate()} disabled={rotate.isPending}>
              New address
            </Button>
          </div>
        ) : (
          <p>Save a sender list to create the address.</p>
        )}
        <form onSubmit={submit} className="flex flex-col gap-2">
          <label htmlFor="allowlist" className="font-medium">
            Allowed senders (one per line: buyer@customer.com or @customer.com)
          </label>
          <textarea
            id="allowlist"
            name="allowlist"
            rows={4}
            defaultValue={data.allowlist.join("\n")}
            className="rounded border border-[var(--line)] bg-[var(--bg)] p-2 font-mono text-xs"
          />
          <span className="flex items-center gap-3">
            <Button type="submit" variant="primary" size="sm" disabled={save.isPending}>
              Save senders
            </Button>
            {message && (
              <span
                role="status"
                className={message.ok ? "text-[var(--good)]" : "text-[var(--bad)]"}
              >
                {message.text}
              </span>
            )}
          </span>
        </form>
      </div>
    </Card>
  );
}

function Members({ app }: { app: AppInfo }) {
  const qc = useQueryClient();
  const members = useQuery({
    queryKey: ["members"],
    queryFn: () =>
      api<unknown>(`/auth/organization/list-members?organizationId=${app.org.id}`).then((r) =>
        asList<Member>(r, "members"),
      ),
  });
  const invitations = useQuery({
    queryKey: ["invitations"],
    queryFn: () =>
      api<unknown>(`/auth/organization/list-invitations?organizationId=${app.org.id}`).then((r) =>
        asList<Invitation>(r, "invitations"),
      ),
  });
  const [error, setError] = useState("");
  const action = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) => api(path, postJson(body)),
    onSuccess: () => {
      setError("");
      void qc.invalidateQueries({ queryKey: ["members"] });
      void qc.invalidateQueries({ queryKey: ["invitations"] });
    },
    onError: (e) => setError((e as Error).message),
  });
  const invite = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    action.mutate({
      path: "/auth/organization/invite-member",
      body: { email: form.get("email"), role: form.get("role"), organizationId: app.org.id },
    });
    e.currentTarget.reset();
  };
  return (
    <Card title="Members">
      {members.isLoading ? (
        <Spinner />
      ) : (
        <table className="w-full text-sm" data-testid="members">
          <tbody>
            {members.data?.map((m) => (
              <tr key={m.id} className="border-b border-[var(--line)] last:border-0">
                <td className="py-2">
                  {m.user.name}
                  <div className="text-xs text-[var(--muted)]">{m.user.email}</div>
                </td>
                <td className="py-2">
                  {m.user.email === app.user.email ? (
                    <Badge tone="accent">{m.role} (you)</Badge>
                  ) : (
                    <select
                      aria-label={`Role for ${m.user.email}`}
                      defaultValue={m.role}
                      className="h-7 rounded border border-[var(--line)] bg-[var(--bg)] px-1"
                      onChange={(e) =>
                        action.mutate({
                          path: "/auth/organization/update-member-role",
                          body: {
                            memberId: m.id,
                            role: e.target.value,
                            organizationId: app.org.id,
                          },
                        })
                      }
                    >
                      <option value="owner">owner</option>
                      <option value="reviewer">reviewer</option>
                      <option value="viewer">viewer</option>
                    </select>
                  )}
                </td>
                <td className="py-2 text-right">
                  {m.user.email !== app.user.email && (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() =>
                        action.mutate({
                          path: "/auth/organization/remove-member",
                          body: { memberIdOrEmail: m.id, organizationId: app.org.id },
                        })
                      }
                    >
                      Remove
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {invitations.data && invitations.data.filter((i) => i.status === "pending").length > 0 && (
        <div className="mt-4">
          <p className="mb-1 text-xs font-medium text-[var(--muted)]">Pending invitations</p>
          <ul className="text-sm">
            {invitations.data
              .filter((i) => i.status === "pending")
              .map((i) => (
                <li key={i.id} className="flex items-center justify-between py-1">
                  <span>
                    {i.email} · {i.role}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      action.mutate({
                        path: "/auth/organization/cancel-invitation",
                        body: { invitationId: i.id },
                      })
                    }
                  >
                    Cancel
                  </Button>
                </li>
              ))}
          </ul>
        </div>
      )}
      <form onSubmit={invite} className="mt-4 flex gap-2">
        <input
          name="email"
          type="email"
          required
          placeholder="colleague@company.com"
          aria-label="Email to invite"
          className="h-8 flex-1 rounded border border-[var(--line)] bg-[var(--bg)] px-2 text-sm"
        />
        <select
          name="role"
          aria-label="Role"
          defaultValue="reviewer"
          className="h-8 rounded border border-[var(--line)] bg-[var(--bg)] px-1 text-sm"
        >
          <option value="reviewer">reviewer</option>
          <option value="viewer">viewer</option>
          <option value="owner">owner</option>
        </select>
        <Button type="submit" size="sm" variant="primary">
          Invite
        </Button>
      </form>
      {error && (
        <div className="mt-3">
          <ErrorState title="Could not update members" message={error} />
        </div>
      )}
    </Card>
  );
}

interface Overrides {
  review?: { hideColumns?: string[] };
  fields?: Record<string, { label: string }>;
  branding?: { accent?: string };
}

function InterfaceOverrides({ app }: { app: AppInfo }) {
  const qc = useQueryClient();
  const current = useQuery({
    queryKey: ["ui-overrides"],
    queryFn: () => api<{ overrides: Overrides }>("/ui-overrides").then((r) => r.overrides),
  });
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  if (current.isLoading)
    return (
      <Card title="Interface">
        <Spinner />
      </Card>
    );
  const overrides = current.data ?? {};
  // Use the pack's own columns (the served manifest already has this org's columns hidden).
  const columns = primaryTableColumns(app.manifest);
  const hidden = new Set(overrides.review?.hideColumns ?? []);
  const allColumns = [
    ...columns.map((c) => c.path),
    ...[...hidden].filter((p) => !columns.some((c) => c.path === p)),
  ];
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const fields: Record<string, { label: string }> = {};
    for (const path of allColumns) {
      const label = String(form.get(`label:${path}`) ?? "").trim();
      if (label) fields[path] = { label };
    }
    const next: Overrides = {
      review: { hideColumns: allColumns.filter((p) => form.get(`hide:${p}`) === "on") },
      fields,
      ...(form.get("accent") ? { branding: { accent: String(form.get("accent")) } } : {}),
    };
    try {
      await api("/ui-overrides", postJson(next, "PUT"));
      await qc.invalidateQueries({ queryKey: keys.app });
      await qc.invalidateQueries({ queryKey: ["ui-overrides"] });
      setMessage({ ok: true, text: "Saved. Reload any open review screen to see the change." });
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    }
  };
  return (
    <Card title="Interface for your organisation">
      <form onSubmit={submit} className="flex flex-col gap-3 text-sm" data-testid="ui-overrides">
        <table className="w-full">
          <thead>
            <tr className="text-left text-xs text-[var(--muted)]">
              <th className="pb-1 font-medium">Review column</th>
              <th className="pb-1 font-medium">Hide</th>
              <th className="pb-1 font-medium">Rename to</th>
            </tr>
          </thead>
          <tbody>
            {allColumns.map((path) => (
              <tr key={path}>
                <td className="py-1">{app.fields.item[path]?.label ?? path}</td>
                <td className="py-1">
                  <input
                    type="checkbox"
                    name={`hide:${path}`}
                    defaultChecked={hidden.has(path)}
                    aria-label={`Hide ${path}`}
                  />
                </td>
                <td className="py-1">
                  <input
                    name={`label:${path}`}
                    defaultValue={overrides.fields?.[path]?.label ?? ""}
                    aria-label={`Rename ${path}`}
                    className="h-7 w-full rounded border border-[var(--line)] bg-[var(--bg)] px-2"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <label className="flex items-center gap-2">
          Accent colour{" "}
          <input
            type="color"
            name="accent"
            defaultValue={overrides.branding?.accent ?? app.manifest.branding.accent}
          />
        </label>
        <span className="flex items-center gap-3">
          <Button type="submit" size="sm" variant="primary">
            Save
          </Button>
          {message && (
            <span
              role="status"
              className={cx(message.ok ? "text-[var(--good)]" : "text-[var(--bad)]")}
            >
              {message.text}
            </span>
          )}
        </span>
      </form>
    </Card>
  );
}

function AuditLog() {
  const audit = useQuery({
    queryKey: ["audit"],
    queryFn: () =>
      api<{
        entries: {
          id: string;
          action: string;
          userId: string | null;
          targetType: string | null;
          createdAt: string;
        }[];
      }>("/audit?limit=50"),
  });
  return (
    <Card title="Recent activity">
      {audit.isLoading ? (
        <Spinner />
      ) : (
        <ul className="divide-y divide-[var(--line)] text-sm" data-testid="audit">
          {audit.data?.entries.map((e) => (
            <li key={e.id} className="flex justify-between py-1.5">
              <span>{e.action.replace(/[._]/g, " ")}</span>
              <span className="text-[var(--muted)]">{relativeTime(e.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function SettingsView({ app }: { app: AppInfo }) {
  const owner = app.user.role === "owner";
  return (
    <div className="mx-auto grid max-w-6xl grid-cols-2 gap-6 p-6">
      <div className="flex flex-col gap-6">
        <Card title="Organisation">
          <dl className="grid grid-cols-[160px_1fr] gap-y-2 text-sm">
            <dt className="text-[var(--muted)]">Name</dt>
            <dd>{app.org.name ?? app.org.id}</dd>
            <dt className="text-[var(--muted)]">Your role</dt>
            <dd>{app.user.role}</dd>
            <dt className="text-[var(--muted)]">Product version</dt>
            <dd>{app.pack.version}</dd>
          </dl>
        </Card>
        {owner && <OrgSettings app={app} />}
        {owner && <InterfaceOverrides app={app} />}
      </div>
      <div className="flex flex-col gap-6">
        {owner && <EmailIntake />}
        {owner && <Members app={app} />}
        {owner && <AuditLog />}
      </div>
    </div>
  );
}
