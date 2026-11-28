import { getPath } from "@kit/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useState } from "react";
import { api, keys, useReference, useRuns } from "./api";
import { Badge, Button, Card, cx, EmptyState, ErrorState, Spinner } from "./components/primitives";
import { FieldValue } from "./fields";
import { relativeTime, STATUS_LABEL } from "./format";
import type { AppInfo, Run, UsageInfo } from "./types";

const STATUS_TONE: Record<string, "neutral" | "good" | "warn" | "bad" | "accent"> = {
  received: "neutral",
  processing: "accent",
  ready_for_review: "warn",
  in_review: "warn",
  approved: "good",
  exported: "good",
  failed: "bad",
  cancelled: "neutral",
};

function navHref(entry: AppInfo["manifest"]["nav"][number]): string {
  switch (entry.view) {
    case "runs":
      return "/";
    case "intake":
      return "/new";
    case "reference":
      return `/reference/${entry.set}`;
    default:
      return `/${entry.view}`;
  }
}

const DEFAULT_LABEL: Record<string, string> = {
  runs: "Runs",
  intake: "New",
  reference: "Reference",
  usage: "Usage",
  settings: "Settings",
  billing: "Billing",
  replay: "Replay sets",
};

export function Shell({ app, children }: { app: AppInfo; children: ReactNode }) {
  const { branding, nav } = app.manifest;
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--fg)]">
      <header className="flex h-14 items-center gap-6 border-b border-[var(--line)] bg-[var(--panel)] px-4">
        <Link to="/" className="flex items-center gap-2 font-semibold">
          {branding.logo ? (
            <img src={branding.logo} alt="" className="h-6 w-6" />
          ) : (
            <span className="h-6 w-6 rounded bg-[var(--accent)]" aria-hidden />
          )}
          {branding.name}
        </Link>
        <nav className="flex items-center gap-1" aria-label="Main">
          {nav.map((entry) => (
            <Link
              key={`${entry.view}-${entry.set ?? ""}`}
              to={navHref(entry)}
              activeOptions={{ exact: entry.view === "runs" }}
              className="rounded-md px-3 py-1.5 text-sm text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--fg)] data-[status=active]:bg-[var(--accent-soft)] data-[status=active]:text-[var(--accent)]"
            >
              {entry.label ?? DEFAULT_LABEL[entry.view]}
            </Link>
          ))}
        </nav>
        <span className="ml-auto flex items-center gap-3 text-sm text-[var(--muted)]">
          <span>
            {app.user.name ?? app.user.email} · {app.org.name ? `${app.org.name} · ` : ""}
            {app.user.role}
          </span>
          <SignOut />
        </span>
      </header>
      <BillingBanner app={app} />
      <QuotaBanner app={app} />
      <main>{children}</main>
    </div>
  );
}

function SignOut() {
  const qc = useQueryClient();
  const signOut = async () => {
    await api("/auth/sign-out", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }).catch(() => {});
    qc.removeQueries();
    window.location.assign("/");
  };
  return (
    <Button size="sm" variant="ghost" onClick={() => void signOut()}>
      Sign out
    </Button>
  );
}

/** Notice at 80% of a limit; at 100% new runs are blocked by the server. */
const day = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";

/** Trial ending, payment past due, ending subscription, read-only (docs/BUILD_SPEC.md, 13.5). */
function BillingBanner({ app }: { app: AppInfo }) {
  const b = app.billing?.banner;
  if (!b) return null;
  const owner = app.user.role === "owner";
  const text = {
    trial_ending: `Your free trial ends on ${day(b.until)}.`,
    past_due: `A payment failed. Update your payment details before ${day(b.until)} to keep full access.`,
    ending: `Your plan will not renew. Full access continues until ${day(b.until)}.`,
    read_only:
      app.billing?.blockedReason ??
      "The account is read-only. You can still view and export everything.",
  }[b.kind];
  const tone =
    b.kind === "read_only" || b.kind === "past_due"
      ? "border-[var(--bad)] bg-[var(--bad-soft)] text-[var(--bad)]"
      : "border-[var(--warn)] bg-[var(--warn-soft)] text-[var(--warn)]";
  return (
    <div
      role="status"
      data-testid="billing-banner"
      className={cx("flex items-center gap-3 border-b px-4 py-2 text-sm", tone)}
    >
      <span>{text}</span>
      {owner && (
        <Link to="/billing" className="font-medium underline">
          {b.kind === "past_due" ? "Update payment" : "Choose a plan"}
        </Link>
      )}
    </div>
  );
}

function QuotaBanner({ app }: { app: AppInfo }) {
  const q = app.quota;
  if (!q || (!q.nearLimit && !q.overLimit)) return null;
  const parts = [
    q.runsLimit !== null ? `${q.runsUsed} of ${q.runsLimit} runs` : null,
    q.pagesLimit !== null ? `${q.pagesUsed} of ${q.pagesLimit} pages` : null,
  ].filter(Boolean);
  const tone = q.overLimit
    ? "border-[var(--bad)] bg-[var(--bad-soft)] text-[var(--bad)]"
    : "border-[var(--warn)] bg-[var(--warn-soft)] text-[var(--warn)]";
  return (
    <div role="status" className={cx("border-b px-4 py-2 text-sm", tone)}>
      {q.overLimit
        ? "This month's allowance is used up: new runs are paused until it resets."
        : "You have used most of this month's allowance."}{" "}
      ({parts.join(", ")})
    </div>
  );
}

function runColumnValue(app: AppInfo, run: Run, column: string): ReactNode {
  if (column === "createdAt") return relativeTime(run.createdAt);
  if (column === "status")
    return <Badge tone={STATUS_TONE[run.status]}>{STATUS_LABEL[run.status] ?? run.status}</Badge>;
  if (column.startsWith("summary.")) {
    const path = column.slice(8);
    return <FieldValue value={getPath(run.summary, path)} meta={app.fields.summary[path]} />;
  }
  if (column === "channel") {
    if (run.channel !== "email" || !run.intake)
      return <span className="text-[var(--muted)]">Upload</span>;
    return (
      <span className="flex min-w-0 items-center gap-2">
        <Badge tone="accent">Email</Badge>
        <span className="truncate" title={run.intake.from}>
          {run.intake.fromName ?? run.intake.from}
          {run.intake.subject ? (
            <span className="text-[var(--muted)]"> · {run.intake.subject}</span>
          ) : null}
        </span>
      </span>
    );
  }
  return String((run as unknown as Record<string, unknown>)[column] ?? "—");
}

function columnLabel(app: AppInfo, column: string): string {
  if (column === "createdAt") return "Created";
  if (column === "status") return "Status";
  if (column === "channel") return "Source";
  if (column.startsWith("summary.")) {
    const path = column.slice(8);
    return app.manifest.fields[path]?.label ?? app.fields.summary[path]?.label ?? path;
  }
  return column;
}

export function RunsView({ app }: { app: AppInfo }) {
  const runs = useRuns();
  const navigate = useNavigate();
  const view = app.manifest.views.runs;
  const canStart = app.manifest.nav.some((n) => n.view === "intake") && !app.billing?.readOnly;
  return (
    <div className="mx-auto max-w-6xl p-6">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">{view.title ?? "Runs"}</h1>
        {canStart && (
          <Link to="/new">
            <Button variant="primary">{app.manifest.views.intake.title}</Button>
          </Link>
        )}
      </div>
      {runs.isLoading && <Spinner />}
      {runs.error && <ErrorState message={(runs.error as Error).message} />}
      {runs.data && runs.data.length === 0 && (
        <EmptyState title="Nothing here yet">
          {canStart ? "Start with a new run." : "Runs will appear here."}
        </EmptyState>
      )}
      {runs.data && runs.data.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)]">
          <table className="w-full text-sm" data-testid="runs-table">
            <thead>
              <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                {view.columns.map((c) => (
                  <th key={c} className="px-3 py-2 font-medium">
                    {columnLabel(app, c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {runs.data.map((run) => (
                <tr
                  key={run.id}
                  className="cursor-pointer border-b border-[var(--line)] last:border-0 hover:bg-[var(--hover)]"
                  onClick={() => void navigate({ to: "/runs/$runId", params: { runId: run.id } })}
                >
                  {view.columns.map((c) => (
                    <td key={c} className="px-3 py-2">
                      {runColumnValue(app, run, c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const ACCEPT_EXT: Record<string, string> = {
  pdf: ".pdf",
  image: ".png,.jpg,.jpeg,.webp",
  xlsx: ".xlsx",
  csv: ".csv",
  text: ".txt,.eml",
};

export function IntakeView({ app }: { app: AppInfo }) {
  const view = app.manifest.views.intake;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const created = await api<{ id: string }>("/runs", {
        method: "POST",
        body: new FormData(e.currentTarget),
      });
      await qc.invalidateQueries({ queryKey: keys.runs });
      await navigate({ to: "/runs/$runId", params: { runId: created.id } });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-2xl p-6">
      <h1 className="mb-1 text-xl font-semibold">{view.title}</h1>
      {view.help && <p className="mb-6 text-sm text-[var(--muted)]">{view.help}</p>}
      <div className="mb-4 flex flex-col gap-2">
        {view.reference.map((set) => (
          <ReferenceStatus key={set} app={app} set={set} />
        ))}
      </div>
      <form onSubmit={submit} className="flex flex-col gap-4">
        {view.inputs.map((kind) => {
          const input = app.pack.inputs[kind];
          if (!input) return null;
          return (
            <label
              key={kind}
              className="flex flex-col gap-1.5 rounded-lg border border-dashed border-[var(--line)] bg-[var(--panel)] p-4"
            >
              <span className="text-sm font-medium">{input.label}</span>
              <input
                type="file"
                name={kind}
                multiple={input.many}
                required
                accept={input.accept.map((a) => ACCEPT_EXT[a] ?? "").join(",")}
                className="text-sm"
                data-testid={`input-${kind}`}
              />
              <span className="text-xs text-[var(--muted)]">
                Accepted: {input.accept.join(", ").toUpperCase()}
                {input.many ? " · several files allowed" : ""}
              </span>
            </label>
          );
        })}
        {error && <ErrorState title="Could not start" message={error} />}
        <div>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? "Uploading…" : "Start"}
          </Button>
        </div>
      </form>
    </div>
  );
}

function ReferenceStatus({ app, set }: { app: AppInfo; set: string }) {
  const ref = useReference(set);
  const label = app.pack.reference[set]?.label ?? set;
  if (ref.isLoading) return <Spinner label={`Checking ${label}`} />;
  return ref.data?.active ? (
    <p className="text-sm">
      <Badge tone="good">Ready</Badge> {label}: version {ref.data.active.version},{" "}
      {ref.data.active.rowCount} rows.{" "}
      <Link to="/reference/$set" params={{ set }} className="text-[var(--accent)] underline">
        Update
      </Link>
    </p>
  ) : (
    <p className="text-sm">
      <Badge tone="bad">Missing</Badge> Import the {label} first.{" "}
      <Link to="/reference/$set" params={{ set }} className="text-[var(--accent)] underline">
        Import
      </Link>
    </p>
  );
}

export function ReferenceView({ app, set }: { app: AppInfo; set: string }) {
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const ref = useReference(set, search);
  const qc = useQueryClient();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const def = app.pack.reference[set];
  const view = app.manifest.views.reference[set];
  const columns = view?.columns ?? def?.columns ?? [];
  const canImport = app.user.role !== "viewer";
  const importFile = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      const r = await api<{
        version: number;
        rowCount: number;
        errors: { row: number; message: string }[];
      }>(`/reference/${set}`, { method: "POST", body: new FormData(form) });
      setResult({
        ok: true,
        text: `Imported version ${r.version}: ${r.rowCount} rows${
          r.errors.length
            ? `, ${r.errors.length} rows skipped (${r.errors
                .slice(0, 3)
                .map((x) => `row ${x.row}`)
                .join(", ")}${r.errors.length > 3 ? "…" : ""})`
            : ""
        }.`,
      });
      form.reset();
      await qc.invalidateQueries({ queryKey: ["reference", set] });
    } catch (err) {
      setResult({ ok: false, text: (err as Error).message });
    }
  };
  if (!def)
    return (
      <div className="p-6">
        <ErrorState message={`Unknown reference set "${set}".`} />
      </div>
    );
  return (
    <div className="mx-auto grid max-w-7xl grid-cols-[1fr_320px] gap-6 p-6">
      <div className="min-w-0">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h1 className="text-xl font-semibold">{view?.title ?? def.label}</h1>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setSearch(q);
            }}
          >
            <input
              aria-label="Search rows"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search"
              className="h-9 w-64 rounded-md border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
            />
            <Button type="submit">Search</Button>
          </form>
        </div>
        {ref.isLoading && <Spinner />}
        {ref.data && !ref.data.active && (
          <EmptyState title={`No ${def.label} imported yet`}>
            Import a CSV or XLSX export on the right.
          </EmptyState>
        )}
        {ref.data?.active && (
          <div className="overflow-auto rounded-lg border border-[var(--line)] bg-[var(--panel)]">
            <table className="w-full text-sm" data-testid="reference-table">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                  <th className="px-3 py-2 font-medium">Row</th>
                  {columns.map((c) => (
                    <th key={c} className="px-3 py-2 font-medium">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ref.data.rows.map((row) => (
                  <tr key={row.id} className="border-b border-[var(--line)] last:border-0">
                    <td className="px-3 py-1.5 text-[var(--muted)] tabular-nums">
                      {row.rowNumber}
                    </td>
                    {columns.map((c) => (
                      <td key={c} className="px-3 py-1.5">
                        {String(row.data[c] ?? "")}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {ref.data.rows.length === 0 && (
              <p className="p-4 text-sm text-[var(--muted)]">No rows match.</p>
            )}
          </div>
        )}
      </div>
      <div className="flex flex-col gap-4">
        {canImport && (
          <Card title="Import a new version">
            <form onSubmit={importFile} className="flex flex-col gap-3">
              <input
                type="file"
                name="file"
                accept=".csv,.xlsx"
                required
                className="text-sm"
                data-testid="reference-file"
              />
              <Button type="submit" variant="primary">
                Import
              </Button>
              {result && (
                <p
                  role="status"
                  className={cx("text-sm", result.ok ? "text-[var(--good)]" : "text-[var(--bad)]")}
                >
                  {result.text}
                </p>
              )}
            </form>
          </Card>
        )}
        <Card title="Versions">
          {ref.data?.versions.length ? (
            <ol className="flex flex-col gap-2 text-sm" data-testid="reference-versions">
              {ref.data.versions.map((v) => (
                <li key={v.id} className="flex items-center justify-between">
                  <span>
                    v{v.version} · {v.rowCount} rows{" "}
                    <span className="text-[var(--muted)]">· {relativeTime(v.createdAt)}</span>
                  </span>
                  {v.active && <Badge tone="good">Active</Badge>}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-[var(--muted)]">No versions yet.</p>
          )}
        </Card>
      </div>
    </div>
  );
}

function monthRange(offset: number): { from: string; to: string } {
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset + 1, 1) - 1);
  return { from: from.toISOString(), to: to.toISOString() };
}

export function UsageView() {
  const [period, setPeriod] = useState<"this" | "last" | "30d">("this");
  const range =
    period === "this"
      ? monthRange(0)
      : period === "last"
        ? monthRange(-1)
        : {
            from: new Date(Date.now() - 30 * 86400_000).toISOString(),
            to: new Date().toISOString(),
          };
  const usage = useQuery({
    queryKey: ["usage", range.from, range.to],
    queryFn: () =>
      api<UsageInfo>(
        `/usage?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`,
      ),
  });
  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">Usage</h1>
        <select
          aria-label="Period"
          value={period}
          onChange={(e) => setPeriod(e.target.value as typeof period)}
          className="h-9 rounded-md border border-[var(--line)] bg-[var(--bg)] px-2 text-sm"
        >
          <option value="this">This month</option>
          <option value="last">Last month</option>
          <option value="30d">Last 30 days</option>
        </select>
      </div>
      {usage.isLoading && <Spinner />}
      {usage.error && <ErrorState title="Not available" message={(usage.error as Error).message} />}
      {usage.data && (
        <div className="grid grid-cols-4 gap-4" data-testid="usage">
          {[
            ["Runs", usage.data.runs.toLocaleString()],
            ["Pages", usage.data.pages.toLocaleString()],
            ["Model calls", usage.data.calls.toLocaleString()],
            ["Model cost", `$${(usage.data.costMicroUsd / 1_000_000).toFixed(2)}`],
          ].map(([label, value]) => (
            <Card key={label}>
              <p className="text-xs text-[var(--muted)]">{label}</p>
              <p className="text-2xl font-semibold tabular-nums">{value}</p>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export function PermissionDenied() {
  return (
    <div className="mx-auto mt-16 w-[480px]">
      <ErrorState
        title="You don't have access"
        message="Your role does not include this page. Ask an owner of your organisation."
      />
    </div>
  );
}
