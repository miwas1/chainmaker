import {
  attentionFlags,
  type FieldMeta,
  type Flag,
  getPath,
  type Item,
  type Panel,
  type SourceRef,
  type TableColumn,
} from "@kit/core";
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import {
  type ComponentType,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { Badge, Button, Card, cx, EmptyState } from "./components/primitives";
import { FieldEditor, FieldValue } from "./fields";
import { formatValue, isMoney, isPrecise, itemValue, STATUS_LABEL } from "./format";
import { SourceChip } from "./source";
import type { AppInfo, RunDetail } from "./types";

/** Everything a panel (built-in or custom) needs. Custom components get the same context. */
export interface ReviewContextValue {
  app: AppInfo;
  detail: RunDetail;
  activeItemId: string | null;
  setActiveItem: (id: string) => void;
  openSource: (source: SourceRef) => void;
  activeSource: SourceRef | null;
  editing: { itemId: string; path: string } | null;
  setEditing: (e: { itemId: string; path: string } | null) => void;
  saveField: (itemId: string, path: string, value: unknown) => void;
  setItemStatus: (itemId: string, status: "approved" | "rejected" | "proposed") => void;
  resolveItemFlag: (itemId: string, index: number) => void;
  resolveRunFlag: (index: number) => void;
  canEdit: boolean;
}

export const ReviewContext = createContext<ReviewContextValue | null>(null);

export function useReview(): ReviewContextValue {
  const ctx = useContext(ReviewContext);
  if (!ctx) throw new Error("useReview must be used inside the review screen");
  return ctx;
}

export type CustomComponents = Record<
  string,
  ComponentType<{ panel: Extract<Panel, { type: "custom" }> }>
>;
export const CustomComponentsContext = createContext<CustomComponents>({});

const SEVERITY_TONE = { block: "bad", review: "warn", info: "neutral" } as const;

function metaFor(app: AppInfo, path: string, override?: Partial<FieldMeta>): FieldMeta {
  const base = app.fields.item[path] ?? app.fields.summary[path];
  const label = app.manifest.fields[path]?.label ?? base?.label ?? path;
  return {
    path,
    label,
    format: base?.format ?? "text",
    nullable: base?.nullable ?? true,
    enumValues: base?.enumValues,
    ...override,
  };
}

function currencyOf(detail: RunDetail): string {
  const s = detail.run.summary as { currency?: string } | null;
  return s?.currency ?? "USD";
}

// ---------- summary ----------

export function SummaryPanel({ panel }: { panel: Extract<Panel, { type: "summary" }> }) {
  const { app, detail } = useReview();
  const summary = detail.run.summary ?? {};
  return (
    <Card title={panel.title ?? "Summary"}>
      <dl className="grid grid-cols-3 gap-x-6 gap-y-3" data-testid="summary-panel">
        {panel.fields.map((path) => {
          const meta = metaFor(app, path);
          const value = getPath(summary, path);
          return (
            <div key={path}>
              <dt className="text-xs text-[var(--muted)]">{meta.label}</dt>
              <dd className="text-sm font-medium">
                <FieldValue
                  value={value}
                  meta={meta}
                  emphasis={
                    path.toLowerCase().includes("unexplained") || path === "difference"
                      ? "nonzero"
                      : undefined
                  }
                />
              </dd>
            </div>
          );
        })}
      </dl>
    </Card>
  );
}

// ---------- form ----------

export function FormPanel({ panel }: { panel: Extract<Panel, { type: "form" }> }) {
  const ctx = useReview();
  const item = ctx.detail.items.find((i) => i.id === ctx.activeItemId);
  if (panel.source === "item" && !item)
    return (
      <Card title={panel.title ?? "Details"}>
        <EmptyState title="Select an item" />
      </Card>
    );
  const record = panel.source === "item" ? (item?.data ?? {}) : (ctx.detail.run.summary ?? {});
  return (
    <Card title={panel.title ?? "Details"}>
      <dl className="flex flex-col gap-2" data-testid="form-panel">
        {panel.fields.map((path) => {
          const meta = metaFor(ctx.app, path);
          const value =
            panel.source === "item" && item ? itemValue(item, path) : getPath(record, path);
          const editing = item && ctx.editing?.itemId === item.id && ctx.editing.path === path;
          return (
            <div key={path} className="grid grid-cols-[160px_1fr] items-start gap-3">
              <dt className="pt-1 text-xs text-[var(--muted)]">{meta.label}</dt>
              <dd className="text-sm">
                {editing && item ? (
                  <FieldEditor
                    meta={meta}
                    value={value}
                    defaultCurrency={currencyOf(ctx.detail)}
                    onSave={(v) => ctx.saveField(item.id, path, v)}
                    onCancel={() => ctx.setEditing(null)}
                  />
                ) : (
                  <span className="flex items-center gap-2">
                    <FieldValue value={value} meta={meta} />
                    {item && panel.source === "item" && (
                      <SourceChip source={item.fieldSources[path]} onOpen={ctx.openSource} />
                    )}
                    {item &&
                      ctx.canEdit &&
                      panel.source === "item" &&
                      path !== "kind" &&
                      path !== "status" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => ctx.setEditing({ itemId: item.id, path })}
                          aria-label={`Edit ${meta.label}`}
                        >
                          Edit
                        </Button>
                      )}
                  </span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </Card>
  );
}

// ---------- table ----------

const features = tableFeatures({});
const helper = createColumnHelper<typeof features, Item>();

function itemFlagSummary(item: Item): { tone: "bad" | "warn" | null; count: number } {
  const open = attentionFlags(item.flags);
  if (open.some((f) => f.severity === "block")) return { tone: "bad", count: open.length };
  if (open.length) return { tone: "warn", count: open.length };
  return { tone: null, count: 0 };
}

function Cell({ item, column, meta }: { item: Item; column: TableColumn; meta: FieldMeta }) {
  const ctx = useReview();
  const value = itemValue(item, column.path);
  const editing = ctx.editing?.itemId === item.id && ctx.editing.path === column.path;
  const fieldFlags = item.flags.filter(
    (f) => !f.resolved && f.path === column.path && f.severity !== "info",
  );
  if (editing) {
    return (
      <FieldEditor
        meta={meta}
        value={value}
        defaultCurrency={currencyOf(ctx.detail)}
        onSave={(v) => ctx.saveField(item.id, column.path, v)}
        onCancel={() => ctx.setEditing(null)}
      />
    );
  }
  const source = item.fieldSources[column.path];
  const editable =
    ctx.canEdit && column.editable !== false && column.path !== "kind" && column.path !== "status";
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: double-click to edit is a shortcut; the E key and the form panel do the same.
    <span
      className={cx(
        "flex items-center gap-1 whitespace-nowrap",
        fieldFlags.length > 0 && "rounded bg-[var(--warn-soft)] px-1",
      )}
      onDoubleClick={() => editable && ctx.setEditing({ itemId: item.id, path: column.path })}
      title={fieldFlags.map((f) => f.message).join("\n") || undefined}
    >
      {column.path === "kind" ? (
        <span>{ctx.app.kinds[item.kind] ?? item.kind}</span>
      ) : (
        <FieldValue value={value} meta={meta} emphasis={column.emphasis} compact />
      )}
      {source && (
        <SourceChip
          source={source}
          onOpen={ctx.openSource}
          active={ctx.activeSource === source.source}
        />
      )}
    </span>
  );
}

export function TablePanel({ panel }: { panel: Extract<Panel, { type: "table" }> }) {
  const ctx = useReview();
  const items = useMemo(
    () => ctx.detail.items.filter((i) => !panel.kinds || panel.kinds.includes(i.kind)),
    [ctx.detail.items, panel.kinds],
  );
  const metas = useMemo(
    () =>
      panel.columns.map((c) =>
        metaFor(ctx.app, c.path, c.format ? { format: c.format } : undefined),
      ),
    [panel.columns, ctx.app],
  );
  const columns = useMemo(
    () =>
      helper.columns(
        panel.columns.map((column, i) =>
          helper.display({
            id: column.path,
            header: () => column.label ?? metas[i]?.label ?? column.path,
            cell: ({ row }) => (
              <Cell item={row.original} column={column} meta={metas[i] as FieldMeta} />
            ),
          }),
        ),
      ),
    [panel.columns, metas],
  );
  const table = useTable({ features, columns, data: items });
  const rows = table.getRowModel().rows;
  const body = useRef<HTMLTableSectionElement>(null);
  useEffect(() => {
    const el = body.current?.querySelector(`[data-item-id="${ctx.activeItemId}"]`);
    el?.scrollIntoView?.({ block: "nearest" });
  }, [ctx.activeItemId]);
  const groups = useMemo(() => {
    if (!panel.groupBy) return [{ key: "", rows }];
    const map = new Map<string, typeof rows>();
    for (const row of rows) {
      const key = String(itemValue(row.original, panel.groupBy) ?? "");
      map.set(key, [...(map.get(key) ?? []), row]);
    }
    return [...map.entries()].map(([key, rs]) => ({ key, rows: rs }));
  }, [rows, panel.groupBy]);

  if (items.length === 0) {
    return (
      <Card title={panel.title ?? "Items"}>
        <EmptyState title="Nothing to review">No items were found for this run.</EmptyState>
      </Card>
    );
  }
  const colSpan = panel.columns.length + 2;
  return (
    <Card title={panel.title ?? `Items (${items.length})`} className="overflow-hidden">
      <div className="-m-4 overflow-x-auto">
        <table className="w-full border-collapse text-sm" data-testid="items-table">
          <thead>
            {table.getHeaderGroups().map((group) => (
              <tr
                key={group.id}
                className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]"
              >
                <th className="w-8 px-2 py-2" aria-label="Flags" />
                {group.headers.map((header) => (
                  <th key={header.id} className="px-2 py-2 font-medium whitespace-nowrap">
                    {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                  </th>
                ))}
                <th className="px-2 py-2 font-medium whitespace-nowrap">Status</th>
              </tr>
            ))}
          </thead>
          <tbody ref={body}>
            {groups.map((group) => (
              <GroupRows
                key={group.key}
                label={
                  panel.groupBy
                    ? panel.groupBy === "kind"
                      ? (ctx.app.kinds[group.key] ?? group.key)
                      : formatValue(group.key)
                    : null
                }
                colSpan={colSpan}
                count={group.rows.length}
              >
                {group.rows.map((row) => {
                  const item = row.original;
                  const flag = itemFlagSummary(item);
                  const active = item.id === ctx.activeItemId;
                  return (
                    <tr
                      key={row.id}
                      data-item-id={item.id}
                      data-active={active || undefined}
                      aria-selected={active}
                      onClick={() => ctx.setActiveItem(item.id)}
                      className={cx(
                        "cursor-pointer border-b border-[var(--line)] align-top hover:bg-[var(--hover)]",
                        active &&
                          "bg-[var(--accent-soft)] outline outline-1 -outline-offset-1 outline-[var(--accent)]",
                        item.status === "rejected" && "opacity-50",
                      )}
                    >
                      <td className="px-2 py-2">
                        {flag.tone && (
                          <span
                            className={cx(
                              "inline-block h-2.5 w-2.5 rounded-full",
                              flag.tone === "bad" ? "bg-[var(--bad)]" : "bg-[var(--warn)]",
                            )}
                            title={`${flag.count} flag(s)`}
                          />
                        )}
                      </td>
                      {row.getAllCells().map((cell) => (
                        <td key={cell.id} className="px-2 py-2">
                          <table.FlexRender cell={cell} />
                        </td>
                      ))}
                      <td className="px-2 py-2">
                        <Badge
                          tone={
                            item.status === "approved" || item.status === "edited"
                              ? "good"
                              : item.status === "rejected"
                                ? "neutral"
                                : "accent"
                          }
                        >
                          {STATUS_LABEL[item.status] ?? item.status}
                        </Badge>
                      </td>
                    </tr>
                  );
                })}
              </GroupRows>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function GroupRows({
  label,
  colSpan,
  count,
  children,
}: {
  label: string | null;
  colSpan: number;
  count: number;
  children: ReactNode;
}) {
  return (
    <>
      {label !== null && (
        <tr className="bg-[var(--hover)]">
          <th colSpan={colSpan} className="px-2 py-1.5 text-left text-xs font-semibold">
            {label} <span className="font-normal text-[var(--muted)]">({count})</span>
          </th>
        </tr>
      )}
      {children}
    </>
  );
}

// ---------- compare ----------

/** Side-by-side grid: one row per `rows` value, one column per `columns` value. */
export function ComparePanel({ panel }: { panel: Extract<Panel, { type: "compare" }> }) {
  const ctx = useReview();
  const meta = metaFor(ctx.app, panel.value, panel.format ? { format: panel.format } : undefined);
  const grids = useMemo(() => {
    const byGroup = new Map<string, Item[]>();
    for (const item of ctx.detail.items) {
      const g = panel.groupBy ? String(itemValue(item, panel.groupBy) ?? "") : "";
      byGroup.set(g, [...(byGroup.get(g) ?? []), item]);
    }
    return [...byGroup.entries()].map(([group, items]) => {
      const rowKeys = [...new Set(items.map((i) => String(itemValue(i, panel.rows) ?? "")))];
      const colKeys = [...new Set(items.map((i) => String(itemValue(i, panel.columns) ?? "")))];
      const cell = (r: string, c: string) =>
        items.find(
          (i) =>
            String(itemValue(i, panel.rows) ?? "") === r &&
            String(itemValue(i, panel.columns) ?? "") === c,
        );
      return { group, rowKeys, colKeys, cell };
    });
  }, [ctx.detail.items, panel]);
  if (ctx.detail.items.length === 0)
    return (
      <Card title={panel.title ?? "Comparison"}>
        <EmptyState title="Nothing to compare" />
      </Card>
    );
  const numeric = (v: unknown) =>
    isMoney(v) ? v.amountMinor : isPrecise(v) ? v.amountMicros : typeof v === "number" ? v : null;
  return (
    <Card title={panel.title ?? "Comparison"}>
      <div className="flex flex-col gap-6" data-testid="compare-panel">
        {grids.map(({ group, rowKeys, colKeys, cell }) => (
          <div key={group}>
            {panel.groupBy && <h3 className="mb-2 text-sm font-semibold">{formatValue(group)}</h3>}
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-xs text-[var(--muted)]">
                  <th className="px-2 py-1.5" />
                  {colKeys.map((c) => (
                    <th key={c} className="px-2 py-1.5 font-medium">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rowKeys.map((r) => {
                  const values = colKeys.map((c) =>
                    numeric(cell(r, c) ? itemValue(cell(r, c) as Item, panel.value) : null),
                  );
                  const present = values.filter((v): v is number => v !== null);
                  const best =
                    panel.best && present.length > 1
                      ? panel.best === "min"
                        ? Math.min(...present)
                        : Math.max(...present)
                      : null;
                  return (
                    <tr key={r} className="border-b border-[var(--line)]">
                      <th className="px-2 py-1.5 text-left font-medium">{r}</th>
                      {colKeys.map((c, i) => {
                        const item = cell(r, c);
                        if (!item)
                          return (
                            <td key={c} className="px-2 py-1.5 text-[var(--muted)]">
                              —
                            </td>
                          );
                        const value = itemValue(item, panel.value);
                        const flagged = attentionFlags(item.flags).length > 0;
                        return (
                          // biome-ignore lint/a11y/useKeyWithClickEvents: J/K move between items from the keyboard.
                          <td
                            key={c}
                            onClick={() => ctx.setActiveItem(item.id)}
                            data-best={best !== null && values[i] === best ? "true" : undefined}
                            className={cx(
                              "cursor-pointer px-2 py-1.5",
                              item.id === ctx.activeItemId && "bg-[var(--accent-soft)]",
                              best !== null &&
                                values[i] === best &&
                                "font-semibold text-[var(--good)]",
                              flagged && "bg-[var(--warn-soft)]",
                            )}
                          >
                            <span className="flex items-center gap-1">
                              <FieldValue value={value} meta={meta} />
                              <SourceChip
                                source={item.fieldSources[panel.value]}
                                onOpen={ctx.openSource}
                              />
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </Card>
  );
}

// ---------- flags ----------

export function FlagsPanel({ panel }: { panel: Extract<Panel, { type: "flags" }> }) {
  const ctx = useReview();
  const runFlags = ctx.detail.run.runFlags
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => f.severity !== "info" || !f.resolved);
  const itemFlags = ctx.detail.items.flatMap((item) =>
    item.flags
      .map((f, i) => ({ item, f, i }))
      .filter(({ f }) => !f.resolved && f.severity !== "info"),
  );
  const open = runFlags.filter(({ f }) => !f.resolved).length + itemFlags.length;
  const row = (f: Flag, action: ReactNode, onClick?: () => void, key?: string) => (
    <li key={key} className="flex items-start gap-2 py-1.5">
      <Badge tone={SEVERITY_TONE[f.severity]}>
        {f.severity === "block" ? "Blocks approval" : f.severity === "review" ? "Review" : "Info"}
      </Badge>
      <button
        type="button"
        className={cx(
          "flex-1 text-left text-sm",
          onClick && "hover:underline",
          f.resolved && "text-[var(--muted)] line-through",
        )}
        onClick={onClick}
      >
        {f.message}
      </button>
      {action}
    </li>
  );
  return (
    <Card title={`${panel.title ?? "Flags"} (${open})`}>
      {open === 0 && runFlags.length === 0 ? (
        <p className="text-sm text-[var(--muted)]" data-testid="flags-panel">
          Nothing needs attention.
        </p>
      ) : (
        <ul className="divide-y divide-[var(--line)]" data-testid="flags-panel">
          {runFlags.map(({ f, i }) =>
            row(
              f,
              f.resolved ? (
                <span className="text-xs text-[var(--muted)]">Resolved</span>
              ) : (
                ctx.canEdit && (
                  <Button size="sm" onClick={() => ctx.resolveRunFlag(i)}>
                    Mark checked
                  </Button>
                )
              ),
              undefined,
              `run-${i}`,
            ),
          )}
          {itemFlags.map(({ item, f, i }) =>
            row(
              f,
              ctx.canEdit && (
                <Button size="sm" onClick={() => ctx.resolveItemFlag(item.id, i)}>
                  Mark checked
                </Button>
              ),
              () => {
                ctx.setActiveItem(item.id);
                const s = (f.path && item.fieldSources[f.path]?.source) || f.sources?.[0];
                if (s) ctx.openSource(s);
              },
              `${item.id}-${i}`,
            ),
          )}
        </ul>
      )}
    </Card>
  );
}

// ---------- custom ----------

export function CustomPanel({ panel }: { panel: Extract<Panel, { type: "custom" }> }) {
  const components = useContext(CustomComponentsContext);
  const Component = components[panel.component];
  if (!Component) {
    return (
      <Card title={panel.title ?? panel.component}>
        <p className="text-sm text-[var(--bad)]">
          Custom component "{panel.component}" is not registered in client.tsx.
        </p>
      </Card>
    );
  }
  return (
    <Card title={panel.title ?? panel.component}>
      <Component panel={panel} />
    </Card>
  );
}

export function PanelView({ panel }: { panel: Panel }) {
  switch (panel.type) {
    case "summary":
      return <SummaryPanel panel={panel} />;
    case "form":
      return <FormPanel panel={panel} />;
    case "table":
      return <TablePanel panel={panel} />;
    case "compare":
      return <ComparePanel panel={panel} />;
    case "flags":
      return <FlagsPanel panel={panel} />;
    case "custom":
      return <CustomPanel panel={panel} />;
  }
}
