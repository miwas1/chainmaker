import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api, postJson } from "./api";
import { Badge, Button, Card, EmptyState, ErrorState, Spinner } from "./components/primitives";
import { relativeTime } from "./format";
import type { AppInfo } from "./types";

interface EvalResult {
  id: string;
  status: string;
  mode: string;
  caseCount: number;
  passed: boolean | null;
  totals: Record<string, number> | null;
  error: string | null;
  createdAt: string;
}

interface EvalSet {
  id: string;
  name: string;
  createdAt: string;
  cases: {
    id: string;
    name: string;
    files: { kind: string; filename: string; size: number }[];
    createdAt: string;
  }[];
  results: EvalResult[];
}

/**
 * Owners only: replay a customer's historical cases (their documents plus the answers their
 * team keyed) through the product, and read the same report as the replay CLI.
 */
export function ReplayView({ app }: { app: AppInfo }) {
  const qc = useQueryClient();
  const sets = useQuery({
    queryKey: ["eval-sets"],
    queryFn: () => api<{ sets: EvalSet[] }>("/eval-sets"),
    refetchInterval: (q) =>
      q.state.data?.sets.some((s) =>
        s.results.some((r) => r.status === "queued" || r.status === "running"),
      )
        ? 3000
        : false,
  });
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["eval-sets"] });

  const createSet = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const name = String(new FormData(form).get("name") ?? "").trim();
    if (!name) return;
    try {
      const res = await api<{ id: string }>("/eval-sets", postJson({ name }));
      form.reset();
      setSelected(res.id);
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const addCase = async (e: FormEvent<HTMLFormElement>, setId: string) => {
    e.preventDefault();
    setError("");
    const form = e.currentTarget;
    try {
      await api(`/eval-sets/${setId}/cases`, { method: "POST", body: new FormData(form) });
      form.reset();
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const run = async (setId: string) => {
    setError("");
    try {
      await api(`/eval-sets/${setId}/run`, postJson({}));
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (sets.isLoading) return <Spinner />;
  if (sets.error) return <ErrorState message={(sets.error as Error).message} />;
  const list = sets.data?.sets ?? [];
  const current = list.find((s) => s.id === selected) ?? list[0];

  return (
    <div
      className="mx-auto grid max-w-6xl grid-cols-[260px_1fr] gap-6 p-6"
      data-testid="replay-view"
    >
      <div className="flex flex-col gap-4">
        <Card title="Replay sets">
          <ul className="flex flex-col gap-1 text-sm">
            {list.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => setSelected(s.id)}
                  className={`w-full rounded px-2 py-1 text-left hover:bg-[var(--hover)] ${current?.id === s.id ? "bg-[var(--accent-soft)] text-[var(--accent)]" : ""}`}
                >
                  {s.name} <span className="text-[var(--muted)]">({s.cases.length})</span>
                </button>
              </li>
            ))}
          </ul>
          <form onSubmit={createSet} className="mt-3 flex gap-2">
            <input
              name="name"
              placeholder="New set name"
              aria-label="New set name"
              className="h-8 min-w-0 flex-1 rounded border border-[var(--line)] bg-[var(--bg)] px-2 text-sm"
            />
            <Button size="sm" type="submit">
              Create
            </Button>
          </form>
        </Card>
      </div>
      <div className="flex flex-col gap-4">
        {error && <ErrorState message={error} />}
        {!current ? (
          <EmptyState title="No replay sets yet">
            Create a set, then add a customer's historical cases to see how the product does on
            them.
          </EmptyState>
        ) : (
          <>
            <Card title={current.name}>
              <div className="mb-3 flex items-center gap-3 text-sm">
                <span>
                  {current.cases.length} case{current.cases.length === 1 ? "" : "s"}
                </span>
                <Button
                  size="sm"
                  variant="primary"
                  className="ml-auto"
                  disabled={current.cases.length === 0}
                  onClick={() => void run(current.id)}
                >
                  Run set
                </Button>
              </div>
              <table className="w-full text-sm">
                <tbody>
                  {current.cases.map((k) => (
                    <tr key={k.id} className="border-t border-[var(--line)]">
                      <td className="py-1">{k.name}</td>
                      <td className="text-[var(--muted)]">
                        {k.files.map((f) => f.filename).join(", ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <form
                onSubmit={(e) => void addCase(e, current.id)}
                className="mt-4 grid grid-cols-[140px_1fr] items-center gap-2 text-sm"
                data-testid="add-case"
              >
                <label htmlFor="case-name">Case name</label>
                <input
                  id="case-name"
                  name="name"
                  className="h-8 rounded border border-[var(--line)] bg-[var(--bg)] px-2"
                />
                {Object.entries(app.pack.inputs).map(([kind, input]) => (
                  <div key={kind} className="contents">
                    <label htmlFor={`case-${kind}`}>{input.label}</label>
                    <input id={`case-${kind}`} name={kind} type="file" multiple={input.many} />
                  </div>
                ))}
                <label htmlFor="case-expected">Expected answer</label>
                <input
                  id="case-expected"
                  name="expected"
                  type="file"
                  accept=".json,application/json"
                  required
                />
                <span />
                <p className="text-xs text-[var(--muted)]">
                  The answer your team keyed, as JSON in the same format as the product's replay
                  cases (expected.json). Documents stay in your organisation and are checked against
                  your active reference data.
                </p>
                <span />
                <Button size="sm" type="submit">
                  Add case
                </Button>
              </form>
            </Card>
            <Card title="Results">
              {current.results.length === 0 ? (
                <p className="text-sm text-[var(--muted)]">Not run yet.</p>
              ) : (
                <table className="w-full text-sm" data-testid="replay-results">
                  <tbody>
                    {current.results.map((r) => (
                      <tr key={r.id} className="border-t border-[var(--line)]">
                        <td className="py-1">{relativeTime(r.createdAt)}</td>
                        <td>
                          {r.status === "done" ? (
                            <Badge tone={r.passed ? "good" : "bad"}>
                              {r.passed ? "Passed" : "Failed"}
                            </Badge>
                          ) : r.status === "failed" ? (
                            <Badge tone="bad">Could not run</Badge>
                          ) : (
                            <Badge tone="neutral">
                              {r.status === "queued" ? "Queued" : "Running"}
                            </Badge>
                          )}
                        </td>
                        <td className="text-[var(--muted)]">
                          {r.totals
                            ? `${r.totals.correct ?? 0} correct · ${r.totals.wrong_unflagged ?? 0} wrong unflagged · ${r.totals.missed_unflagged ?? 0} missed unflagged`
                            : (r.error ?? `${r.caseCount} cases`)}
                        </td>
                        <td className="text-right">
                          {r.status === "done" && (
                            <a
                              href={`/api/eval-results/${r.id}/report`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[var(--accent)] underline"
                            >
                              Open report
                            </a>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
