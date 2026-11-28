import { attentionFlags, type Item, primaryTableColumns, type SourceRef } from "@kit/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, postJson, useItemMutation, useRun, useRunAction } from "./api";
import { Badge, Button, cx, Dialog, ErrorState, Kbd, Spinner } from "./components/primitives";
import { STATUS_LABEL } from "./format";
import { PanelView, ReviewContext, type ReviewContextValue } from "./panels";
import { SourceViewer } from "./source";
import type { AppInfo } from "./types";

const STAGES = [
  { key: "queued", label: "Queued" },
  { key: "prepare", label: "Reading documents" },
  { key: "extract", label: "Extracting and verifying" },
  { key: "check", label: "Checking against reference data" },
  { key: "ready", label: "Ready" },
];

export const SHORTCUTS: [string, string][] = [
  ["J / ↓", "Next item"],
  ["K / ↑", "Previous item"],
  ["N", "Next flagged item"],
  ["A", "Approve item"],
  ["R", "Reject item"],
  ["E", "Edit the item (flagged field first)"],
  ["C", "Mark the item's flags as checked"],
  ["O / Enter", "Open the item's source"],
  ["Shift + A", "Approve all unflagged items"],
  ["Ctrl / ⌘ + Enter", "Approve the run"],
  ["X", "Export (after approval)"],
  ["?", "Show or hide shortcuts"],
  ["Esc", "Close editor or this help"],
];

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return (
    !!el &&
    (el.tagName === "INPUT" ||
      el.tagName === "TEXTAREA" ||
      el.tagName === "SELECT" ||
      el.isContentEditable)
  );
}

function primarySource(item: Item | undefined): SourceRef | null {
  if (!item) return null;
  const flagged = attentionFlags(item.flags).find((f) => f.path && item.fieldSources[f.path]);
  if (flagged?.path) return item.fieldSources[flagged.path]?.source ?? null;
  const first = Object.values(item.fieldSources)[0];
  return first?.source ?? item.sources[0] ?? null;
}

function Progress({ stage }: { stage: string | null }) {
  const index = Math.max(
    0,
    STAGES.findIndex((s) => s.key === stage),
  );
  return (
    <div
      className="mx-auto mt-16 w-[420px] rounded-lg border border-[var(--line)] bg-[var(--panel)] p-6"
      role="status"
      aria-live="polite"
    >
      <p className="mb-4 font-semibold">Processing</p>
      <ol className="flex flex-col gap-2">
        {STAGES.slice(0, -1).map((s, i) => (
          <li
            key={s.key}
            className={cx("flex items-center gap-2 text-sm", i > index && "text-[var(--muted)]")}
          >
            <span
              className={cx(
                "h-2.5 w-2.5 rounded-full",
                i < index
                  ? "bg-[var(--good)]"
                  : i === index
                    ? "animate-pulse bg-[var(--accent)]"
                    : "bg-[var(--line)]",
              )}
            />
            {s.label}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The review screen: panels from the manifest beside a source viewer, driven from the keyboard. */
export function ReviewView({ app, runId }: { app: AppInfo; runId: string }) {
  const query = useRun(runId);
  const itemMutation = useItemMutation(runId);
  const runAction = useRunAction(runId);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [activeSource, setActiveSource] = useState<SourceRef | null>(null);
  const [editing, setEditing] = useState<{ itemId: string; path: string } | null>(null);
  const [help, setHelp] = useState(false);
  const [message, setMessage] = useState<string>("");
  const lastActivity = useRef(Date.now());
  const detail = query.data;
  const items = detail?.items ?? [];
  const canEdit =
    app.user.role !== "viewer" &&
    (detail?.run.status === "in_review" || detail?.run.status === "ready_for_review");

  // Start on the first item once the run is ready (flagged items come first).
  useEffect(() => {
    if (!activeItemId && items[0]) {
      setActiveItemId(items[0].id);
      setActiveSource(primarySource(items[0]));
    }
  }, [items, activeItemId]);

  // Active review time: count 30 s slices while the tab is visible and someone is working.
  useEffect(() => {
    if (!canEdit) return;
    const mark = () => {
      lastActivity.current = Date.now();
    };
    window.addEventListener("keydown", mark);
    window.addEventListener("pointerdown", mark);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && Date.now() - lastActivity.current < 60_000) {
        void api(`/runs/${runId}/review-time`, postJson({ seconds: 30 })).catch(() => {});
      }
    }, 30_000);
    return () => {
      window.removeEventListener("keydown", mark);
      window.removeEventListener("pointerdown", mark);
      clearInterval(timer);
    };
  }, [canEdit, runId]);

  const setActiveItem = useCallback(
    (id: string) => {
      setActiveItemId(id);
      setEditing(null);
      setActiveSource(primarySource(items.find((i) => i.id === id)));
    },
    [items],
  );

  const move = useCallback(
    (delta: number) => {
      if (!items.length) return;
      const index = items.findIndex((i) => i.id === activeItemId);
      const next = items[Math.min(items.length - 1, Math.max(0, index + delta))];
      if (next) setActiveItem(next.id);
    },
    [items, activeItemId, setActiveItem],
  );

  const run = useCallback(async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn();
      setMessage(done ?? "");
    } catch (e) {
      setMessage((e as Error).message);
    }
  }, []);

  // Approval may teach the product (e.g. a customer part-number alias); say so.
  const approve = useCallback(async () => {
    try {
      const res = (await runAction.mutateAsync({ path: "/approve" })) as {
        learned?: { added: number; updated: number }[];
      };
      const rows = (res.learned ?? []).reduce((n, l) => n + l.added + l.updated, 0);
      setMessage(
        rows > 0
          ? `Run approved. Learned ${rows} correction${rows === 1 ? "" : "s"} for next time.`
          : "Run approved.",
      );
    } catch (e) {
      setMessage((e as Error).message);
    }
  }, [runAction]);

  const ctx: ReviewContextValue | null = detail
    ? {
        app,
        detail,
        activeItemId,
        setActiveItem,
        openSource: (s) => setActiveSource(s),
        activeSource,
        editing,
        setEditing,
        saveField: (itemId, path, value) => {
          setEditing(null);
          itemMutation.mutate(
            { itemId, patch: { set: { [path]: value } } },
            { onError: (e) => setMessage(e.message) },
          );
        },
        setItemStatus: (itemId, status) =>
          itemMutation.mutate(
            { itemId, patch: { status } },
            { onError: (e) => setMessage(e.message) },
          ),
        resolveItemFlag: (itemId, index) =>
          itemMutation.mutate({ itemId, patch: { resolveFlags: [index] } }),
        resolveRunFlag: (index) =>
          void run(() =>
            runAction.mutateAsync({ path: "/flags/resolve", body: { indices: [index] } }),
          ),
        canEdit,
      }
    : null;

  const exportFile = useCallback(
    (exportId: string) =>
      run(async () => {
        const created = await api<{ id: string }>(`/runs/${runId}/exports`, postJson({ exportId }));
        const a = document.createElement("a");
        a.href = `/api/exports/${created.id}`;
        a.download = "";
        document.body.appendChild(a);
        a.click();
        a.remove();
        await query.refetch();
      }, "Export ready."),
    [run, runId, query],
  );

  const tableColumns = useMemo(
    () =>
      primaryTableColumns(app.manifest).filter(
        (c) => c.path !== "kind" && c.path !== "status" && c.editable !== false,
      ),
    [app.manifest],
  );

  // Keyboard-first review.
  useEffect(() => {
    if (!ctx) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setHelp(false);
        setEditing(null);
        return;
      }
      if (isTyping(e.target) || editing) return;
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        if (canEdit && detail?.canApprove) void approve();
        else if (canEdit) setMessage("Resolve every blocking flag first.");
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const active = items.find((i) => i.id === activeItemId);
      const key = e.key;
      const firstExport = app.pack.exports[0];
      if (
        key === "x" &&
        firstExport &&
        (detail?.run.status === "approved" || detail?.run.status === "exported")
      ) {
        void exportFile(firstExport.id);
        return;
      }
      if (key === "?") return setHelp((h) => !h);
      if (key === "j" || key === "ArrowDown" || key === "k" || key === "ArrowUp") {
        e.preventDefault();
        move(key === "j" || key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (key === "n") {
        const start = items.findIndex((i) => i.id === activeItemId);
        const ordered = [...items.slice(start + 1), ...items.slice(0, start + 1)];
        const next = ordered.find((i) => attentionFlags(i.flags).length > 0);
        if (next) setActiveItem(next.id);
        else setMessage("No flagged items left.");
        return;
      }
      if ((key === "o" || key === "Enter") && active) return setActiveSource(primarySource(active));
      if (!canEdit) return;
      if (key === "A" && e.shiftKey) {
        void run(
          () =>
            runAction.mutateAsync({
              path: "/items/bulk",
              body: { action: "approve", unflaggedOnly: true },
            }),
          "Approved all unflagged items.",
        );
        return;
      }
      if (!active) return;
      if (key === "a") {
        ctx.setItemStatus(active.id, "approved");
        return move(1);
      }
      if (key === "r") {
        ctx.setItemStatus(active.id, "rejected");
        return move(1);
      }
      if (key === "c") {
        const indices = active.flags.flatMap((f, i) =>
          !f.resolved && f.severity !== "info" ? [i] : [],
        );
        if (indices.length)
          itemMutation.mutate({ itemId: active.id, patch: { resolveFlags: indices } });
        return;
      }
      if (key === "e") {
        e.preventDefault();
        const flaggedPath = attentionFlags(active.flags).find(
          (f) => f.path && tableColumns.some((c) => c.path === f.path),
        )?.path;
        const path = flaggedPath ?? tableColumns[0]?.path;
        if (path) setEditing({ itemId: active.id, path });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (query.isLoading)
    return (
      <div className="p-8">
        <Spinner />
      </div>
    );
  if (query.error)
    return (
      <div className="p-8">
        <ErrorState message={(query.error as Error).message} />
      </div>
    );
  if (!detail || !ctx) return null;
  const { run: r } = detail;
  if (r.status === "received" || r.status === "processing") return <Progress stage={r.stage} />;
  if (r.status === "failed") {
    return (
      <div className="mx-auto mt-16 w-[520px]">
        <ErrorState
          title="This run failed"
          message={r.failureReason ?? "Processing failed."}
          action={
            canEdit || app.user.role !== "viewer" ? (
              <Button
                variant="primary"
                onClick={() =>
                  void run(() => runAction.mutateAsync({ path: "/retry" }), "Retrying…")
                }
              >
                Retry
              </Button>
            ) : null
          }
        />
      </div>
    );
  }

  const panels = app.manifest.views.review.panels;
  const reviewed = items.filter((i) => i.status !== "proposed").length;
  const exportable = r.status === "approved" || r.status === "exported";

  return (
    <ReviewContext.Provider value={ctx}>
      <div className="flex h-[calc(100vh-56px)] flex-col">
        <div className="flex items-center gap-3 border-b border-[var(--line)] bg-[var(--panel)] px-4 py-2">
          <Badge tone={exportable ? "good" : "accent"}>{STATUS_LABEL[r.status] ?? r.status}</Badge>
          <span className="text-sm text-[var(--muted)]" data-testid="review-progress">
            {reviewed} of {items.length} reviewed
          </span>
          {message && (
            <span className="text-sm text-[var(--warn)]" role="status">
              {message}
            </span>
          )}
          <span className="ml-auto flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => setHelp(true)}>
              Shortcuts <Kbd>?</Kbd>
            </Button>
            {canEdit && (
              <Button
                size="sm"
                onClick={() =>
                  void run(
                    () =>
                      runAction.mutateAsync({
                        path: "/items/bulk",
                        body: { action: "approve", unflaggedOnly: true },
                      }),
                    "Approved all unflagged items.",
                  )
                }
              >
                Approve unflagged
              </Button>
            )}
            {canEdit && (
              <Button
                size="sm"
                variant="primary"
                disabled={!detail.canApprove}
                title={detail.canApprove ? "" : "Resolve every blocking flag first"}
                onClick={() => void approve()}
              >
                Approve run
              </Button>
            )}
            {exportable &&
              app.pack.exports.map((x) => (
                <Button
                  key={x.id}
                  size="sm"
                  variant="primary"
                  onClick={() => void exportFile(x.id)}
                >
                  Export {x.label}
                </Button>
              ))}
          </span>
        </div>
        <div
          className={cx(
            "grid min-h-0 flex-1",
            app.manifest.views.review.layout === "split"
              ? "grid-cols-[minmax(380px,40%)_1fr]"
              : "grid-cols-1",
          )}
        >
          {app.manifest.views.review.layout === "split" && (
            <aside className="min-h-0 border-r border-[var(--line)] bg-[var(--panel)]">
              <SourceViewer source={activeSource} documents={detail.documents} />
            </aside>
          )}
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4">
            {panels.map((panel, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: panels are positional in the manifest.
              <PanelView key={i} panel={panel} />
            ))}
          </div>
        </div>
      </div>
      <Dialog open={help} title="Keyboard shortcuts" onClose={() => setHelp(false)}>
        <dl className="grid grid-cols-[120px_1fr] gap-y-2 text-sm">
          {SHORTCUTS.map(([k, label]) => (
            <div key={k} className="contents">
              <dt>
                <Kbd>{k}</Kbd>
              </dt>
              <dd>{label}</dd>
            </div>
          ))}
        </dl>
      </Dialog>
    </ReviewContext.Provider>
  );
}
