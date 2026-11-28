import { type FormEvent, StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

/**
 * Plain, unstyled review page for the Phase 2 walking skeleton. It talks to the same API the
 * manifest renderer will use (Phase 4) and is replaced by it.
 */

type Json = Record<string, unknown>;
interface AppInfo {
  product: { name: string };
  pack: {
    inputs: Record<string, { label: string; many: boolean }>;
    reference: Record<string, { label: string }>;
    exports: { id: string; label: string }[];
  };
}
interface Flag {
  code: string;
  severity: string;
  message: string;
  path?: string;
  resolved?: unknown;
}
interface Item {
  id: string;
  kind: string;
  status: string;
  data: Json;
  flags: Flag[];
  sources: Json[];
}
interface RunDetail {
  run: Json & {
    id: string;
    status: string;
    stage: string | null;
    runFlags: Flag[];
    summary: Json | null;
    failureReason: string | null;
  };
  items: Item[];
  documents: { id: string; filename: string }[];
  canApprove: boolean;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, init);
  const body = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new Error(body.message ?? `HTTP ${res.status}`);
  return body;
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

function fmt(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object" && value && "amountMinor" in value) {
    const m = value as { amountMinor: number; currency: string };
    return `${(m.amountMinor / 100).toFixed(2)} ${m.currency}`;
  }
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function sourceLabel(s: Json): string {
  if (s.kind === "pdf") return `p.${s.page} "${String(s.quote).slice(0, 60)}"`;
  if (s.kind === "sheet") return `${s.sheet} row ${s.row}`;
  if (s.kind === "reference") return `ledger row ${s.rowNumber}`;
  if (s.kind === "image") return `image p.${s.page ?? 1}`;
  return String(s.kind);
}

function Reference({ name, label }: { name: string; label: string }) {
  const [info, setInfo] = useState<Json | null>(null);
  const [msg, setMsg] = useState("");
  const load = useCallback(
    () =>
      api<Json>(`/reference/${name}?limit=5`)
        .then(setInfo)
        .catch((e) => setMsg(e.message)),
    [name],
  );
  useEffect(() => void load(), [load]);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      const r = await api<Json>(`/reference/${name}`, {
        method: "POST",
        body: new FormData(e.currentTarget),
      });
      setMsg(
        `Imported version ${r.version}: ${r.rowCount} rows, ${(r.errors as unknown[]).length} errors.`,
      );
      void load();
    } catch (err) {
      setMsg((err as Error).message);
    }
  };
  const active = info?.active as Json | null;
  return (
    <section>
      <h3>{label}</h3>
      <p>
        {active
          ? `Active version ${active.version} (${active.rowCount} rows)`
          : "Not imported yet."}
      </p>
      <form onSubmit={submit}>
        <input type="file" name="file" accept=".csv,.xlsx" required />{" "}
        <button type="submit">Import</button>
      </form>
      <p>{msg}</p>
    </section>
  );
}

function NewRun({ app, onCreated }: { app: AppInfo; onCreated: (id: string) => void }) {
  const [msg, setMsg] = useState("");
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      const r = await api<{ id: string }>("/runs", {
        method: "POST",
        body: new FormData(e.currentTarget),
      });
      onCreated(r.id);
    } catch (err) {
      setMsg((err as Error).message);
    }
  };
  return (
    <form onSubmit={submit}>
      {Object.entries(app.pack.inputs).map(([kind, input]) => (
        <p key={kind}>
          <label>
            {input.label}: <input type="file" name={kind} multiple={input.many} required />
          </label>
        </p>
      ))}
      <button type="submit">Start run</button> <span>{msg}</span>
    </form>
  );
}

function Run({ id, app }: { id: string; app: AppInfo }) {
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [msg, setMsg] = useState("");
  const load = useCallback(
    () =>
      api<RunDetail>(`/runs/${id}`)
        .then(setDetail)
        .catch((e) => setMsg(e.message)),
    [id],
  );
  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (!detail || ["received", "processing"].includes(detail.run.status)) void load();
    }, 1500);
    return () => clearInterval(timer);
  }, [load, detail]);
  if (!detail) return <p>Loading… {msg}</p>;
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setMsg("");
      await load();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const patch = (itemId: string, body: unknown) =>
    api(`/runs/${id}/items/${itemId}`, { ...json(body), method: "PATCH" });
  const { run, items } = detail;
  return (
    <div>
      <h2>
        Run {run.id.slice(0, 8)}: {run.status} {run.stage ? `(${run.stage})` : ""}
      </h2>
      {run.failureReason && (
        <p>
          Failed: {run.failureReason}{" "}
          <button type="button" onClick={() => act(() => api(`/runs/${id}/retry`, json({})))}>
            Retry
          </button>
        </p>
      )}
      <p>{msg}</p>
      {run.summary && (
        <table>
          <tbody>
            {Object.entries(run.summary).map(([k, v]) => (
              <tr key={k}>
                <th align="left">{k}</th>
                <td>{fmt(v)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h3>Run flags</h3>
      <ul>
        {run.runFlags.map((f, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: flags are addressed by position in the API.
          <li key={`${f.code}-${i}`}>
            [{f.severity}] {f.code}: {f.message}{" "}
            {f.resolved ? (
              "(resolved)"
            ) : (
              <button
                type="button"
                onClick={() => act(() => api(`/runs/${id}/flags/resolve`, json({ indices: [i] })))}
              >
                Resolve
              </button>
            )}
          </li>
        ))}
      </ul>
      <h3>Items ({items.length})</h3>
      <button
        type="button"
        onClick={() =>
          act(() => api(`/runs/${id}/items/bulk`, json({ action: "approve", unflaggedOnly: true })))
        }
      >
        Approve all unflagged
      </button>{" "}
      <button
        type="button"
        disabled={!detail.canApprove}
        onClick={() => act(() => api(`/runs/${id}/approve`, json({})))}
      >
        Approve run
      </button>{" "}
      {["approved", "exported"].includes(run.status) &&
        app.pack.exports.map((e) => (
          <button
            key={e.id}
            type="button"
            onClick={() =>
              act(async () => {
                const r = await api<{ id: string }>(
                  `/runs/${id}/exports`,
                  json({ exportId: e.id }),
                );
                window.location.href = `/api/exports/${r.id}`;
              })
            }
          >
            Export {e.label}
          </button>
        ))}
      <table border={1} cellPadding={4}>
        <thead>
          <tr>
            <th>Kind</th>
            <th>Status</th>
            <th>Data</th>
            <th>Flags</th>
            <th>Sources</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td>{item.kind}</td>
              <td>{item.status}</td>
              <td>
                {Object.entries(item.data).map(([k, v]) => (
                  <div key={k}>
                    {k}: {fmt(v)}
                  </div>
                ))}
              </td>
              <td>
                {item.flags.map((f, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: flags are addressed by position in the API.
                  <div key={`${f.code}-${i}`}>
                    [{f.severity}] {f.message}{" "}
                    {f.resolved ? (
                      "(resolved)"
                    ) : (
                      <button
                        type="button"
                        onClick={() => act(() => patch(item.id, { resolveFlags: [i] }))}
                      >
                        Resolve
                      </button>
                    )}
                  </div>
                ))}
              </td>
              <td>
                {item.sources.map((s, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: sources have no id of their own.
                  <div key={`${item.id}-s${i}`}>
                    {s.documentId ? (
                      <a
                        href={`/api/documents/${s.documentId}/content`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {sourceLabel(s)}
                      </a>
                    ) : (
                      sourceLabel(s)
                    )}
                  </div>
                ))}
              </td>
              <td>
                <button
                  type="button"
                  onClick={() => act(() => patch(item.id, { status: "approved" }))}
                >
                  Approve
                </button>
                <button
                  type="button"
                  onClick={() => act(() => patch(item.id, { status: "rejected" }))}
                >
                  Reject
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const path = window.prompt("Field to edit (e.g. note)");
                    if (!path) return;
                    const raw = window.prompt('New value (JSON, e.g. "text" or 12)');
                    if (raw === null) return;
                    void act(() => patch(item.id, { set: { [path]: JSON.parse(raw) } }));
                  }}
                >
                  Edit
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PlainApp() {
  const [app, setApp] = useState<AppInfo | null>(null);
  const [runs, setRuns] = useState<Json[]>([]);
  const [route, setRoute] = useState(window.location.hash);
  const [error, setError] = useState("");
  useEffect(() => {
    api<AppInfo>("/app")
      .then(setApp)
      .catch((e) => setError(e.message));
    api<{ runs: Json[] }>("/runs")
      .then((r) => setRuns(r.runs))
      .catch(() => {});
    const onHash = () => setRoute(window.location.hash);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  if (error) return <p>{error}</p>;
  if (!app) return <p>Loading…</p>;
  const runId = route.match(/^#\/runs\/([\w-]+)/)?.[1];
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", margin: 24 }}>
      <h1>
        <a href="#/">{app.product.name}</a>
      </h1>
      {runId ? (
        <Run id={runId} app={app} />
      ) : (
        <>
          {Object.entries(app.pack.reference).map(([name, ref]) => (
            <Reference key={name} name={name} label={ref.label} />
          ))}
          <h3>New run</h3>
          <NewRun
            app={app}
            onCreated={(id) => {
              window.location.hash = `#/runs/${id}`;
            }}
          />
          <h3>Runs</h3>
          <ul>
            {runs.map((r) => (
              <li key={String(r.id)}>
                <a href={`#/runs/${r.id}`}>{String(r.id).slice(0, 8)}</a> {String(r.status)}{" "}
                {String(r.createdAt)}
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}

/** Mounts the plain review page into #root. */
export function mountPlainApp(rootId = "root"): void {
  const root = document.getElementById(rootId);
  if (!root) throw new Error(`Missing #${rootId}`);
  createRoot(root).render(
    <StrictMode>
      <PlainApp />
    </StrictMode>,
  );
}
