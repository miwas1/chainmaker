import { getPath } from "@kit/core";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useState } from "react";
import { api, keys, useReference, useRuns, useUsage } from "./api";
import { Badge, Button, Card, cx, EmptyState, ErrorState, Spinner } from "./components/primitives";
import { FieldValue } from "./fields";
import { relativeTime, STATUS_LABEL } from "./format";
import type { AppInfo, Run } from "./types";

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
        <span className="ml-auto text-sm text-[var(--muted)]">
          {app.user.name ?? app.user.email} · {app.user.role}
        </span>
      </header>
      <main>{children}</main>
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
  return String((run as unknown as Record<string, unknown>)[column] ?? "—");
}

function columnLabel(app: AppInfo, column: string): string {
  if (column === "createdAt") return "Created";
  if (column === "status") return "Status";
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
  const canStart = app.manifest.nav.some((n) => n.view === "intake");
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

export function UsageView() {
  const usage = useUsage();
  return (
    <div className="mx-auto max-w-4xl p-6">
      <h1 className="mb-4 text-xl font-semibold">Usage (last 30 days)</h1>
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

export function SettingsView({ app }: { app: AppInfo }) {
  return (
    <div className="mx-auto max-w-2xl p-6">
      <h1 className="mb-4 text-xl font-semibold">Settings</h1>
      <Card title="Organisation">
        <dl className="grid grid-cols-[160px_1fr] gap-y-2 text-sm">
          <dt className="text-[var(--muted)]">Organisation</dt>
          <dd>{app.org.name ?? app.org.id}</dd>
          <dt className="text-[var(--muted)]">Your role</dt>
          <dd>{app.user.role}</dd>
          <dt className="text-[var(--muted)]">Product version</dt>
          <dd>{app.pack.version}</dd>
        </dl>
      </Card>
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
