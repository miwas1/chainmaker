import type { FieldSource, SourceRef } from "@kit/core";
import { type ReactElement, useEffect, useMemo, useRef, useState } from "react";
import { usePrepared, useReferenceRow } from "./api";
import { Button, cx, Spinner } from "./components/primitives";
import { findQuoteItems, openPdf, type PdfPageView } from "./pdf";
import type { DocumentInfo } from "./types";

export function sourceLabel(source: SourceRef): string {
  switch (source.kind) {
    case "pdf":
      return `p.${source.page}`;
    case "sheet":
      return `row ${source.row}`;
    case "image":
      return `image${source.page ? ` p.${source.page}` : ""}`;
    case "text":
      return "text";
    case "reference":
      return `ref row ${source.rowNumber ?? ""}`.trim();
  }
}

const STATUS_STYLE: Record<string, string> = {
  verified: "border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)]",
  unverified: "border-dashed border-[var(--warn)] text-[var(--warn)] bg-[var(--warn-soft)]",
  missing: "border-[var(--bad)] text-[var(--bad)] bg-[var(--bad-soft)]",
};

/**
 * Every sourced value shows a chip. Verified, unverified and missing sources look different;
 * clicking opens the source viewer at the right place.
 */
export function SourceChip({
  source,
  onOpen,
  active,
}: {
  source: FieldSource | undefined;
  onOpen?: (s: SourceRef) => void;
  active?: boolean;
}) {
  if (!source) {
    return (
      <span
        className={cx(
          "inline-flex items-center rounded border px-1 text-[10px] font-medium",
          STATUS_STYLE.missing,
        )}
        title="No source"
      >
        no source
      </span>
    );
  }
  const title =
    source.status === "verified"
      ? "Source verified"
      : "Source not verified: check it against the document";
  return (
    <button
      type="button"
      data-status={source.status}
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onOpen?.(source.source);
      }}
      className={cx(
        "inline-flex items-center gap-0.5 rounded border px-1 text-[10px] font-medium leading-4 hover:brightness-95",
        STATUS_STYLE[source.status],
        active && "ring-2 ring-[var(--accent)]",
      )}
    >
      {source.status === "verified" ? "✓" : source.status === "unverified" ? "?" : "!"}{" "}
      {sourceLabel(source.source)}
    </button>
  );
}

function PdfSource({
  documentId,
  page: initialPage,
  quote,
}: {
  documentId: string;
  page: number;
  quote?: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PdfPageView | null>(null);
  const [page, setPage] = useState(initialPage);
  const [scale, setScale] = useState(1.25);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [found, setFound] = useState<boolean | null>(null);

  useEffect(() => setPage(initialPage), [initialPage]);
  useEffect(() => {
    let cancelled = false;
    let view: PdfPageView | null = null;
    setState("loading");
    openPdf(`/api/documents/${documentId}/content`)
      .then((v) => {
        view = v;
        if (!cancelled) setPdf(v);
      })
      .catch(() => !cancelled && setState("error"));
    return () => {
      cancelled = true;
      view?.destroy();
    };
  }, [documentId]);

  useEffect(() => {
    if (!pdf || !container.current) return;
    let cancelled = false;
    pdf
      .render(page, container.current, scale)
      .then(({ spans, items }) => {
        if (cancelled) return;
        setState("ready");
        if (!quote) return setFound(null);
        const hits = findQuoteItems(items, quote);
        setFound(hits.length > 0);
        for (const i of hits) spans[i]?.classList.add("kit-highlight");
        spans[hits[0] ?? -1]?.scrollIntoView({ block: "center" });
      })
      .catch(() => !cancelled && setState("error"));
    return () => {
      cancelled = true;
    };
  }, [pdf, page, scale, quote]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-[var(--line)] px-3 py-2 text-sm">
        <Button
          size="sm"
          onClick={() => setPage((p) => Math.max(1, p - 1))}
          disabled={page <= 1}
          aria-label="Previous page"
        >
          ‹
        </Button>
        <span data-testid="pdf-page">
          Page {page} of {pdf?.pageCount ?? "…"}
        </span>
        <Button
          size="sm"
          onClick={() => setPage((p) => Math.min(pdf?.pageCount ?? p, p + 1))}
          disabled={!!pdf && page >= pdf.pageCount}
          aria-label="Next page"
        >
          ›
        </Button>
        <span className="ml-auto flex items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setScale((s) => Math.max(0.5, s - 0.25))}
            aria-label="Zoom out"
          >
            −
          </Button>
          <span className="w-10 text-center tabular-nums">{Math.round(scale * 100)}%</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setScale((s) => Math.min(3, s + 0.25))}
            aria-label="Zoom in"
          >
            +
          </Button>
        </span>
      </div>
      {quote && found === false && state === "ready" && (
        <p className="border-b border-[var(--line)] bg-[var(--warn-soft)] px-3 py-1.5 text-xs text-[var(--warn)]">
          The quote could not be found in this page's text (it may be a scan). Check by eye.
        </p>
      )}
      <div className="relative flex-1 overflow-auto bg-[var(--hover)] p-4">
        {state === "loading" && <Spinner label="Opening document" />}
        {state === "error" && (
          <p className="text-sm text-[var(--bad)]">The document could not be displayed.</p>
        )}
        <div ref={container} className="kit-pdf-page relative mx-auto bg-white shadow" />
      </div>
    </div>
  );
}

function SheetSource({
  documentId,
  sheet,
  row,
}: {
  documentId: string;
  sheet: string;
  row: number;
}) {
  const prepared = usePrepared(documentId);
  const target = useRef<HTMLTableRowElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll again whenever the data or cited row changes.
  useEffect(() => target.current?.scrollIntoView({ block: "center" }), [prepared.data, row]);
  if (prepared.isLoading) return <Spinner label="Opening spreadsheet" />;
  if (!prepared.data?.sheets)
    return <p className="p-4 text-sm text-[var(--bad)]">The spreadsheet could not be displayed.</p>;
  const sh = prepared.data.sheets.find((s) => s.name === sheet) ?? prepared.data.sheets[0];
  return (
    <div className="h-full overflow-auto p-3">
      <p className="mb-2 text-xs text-[var(--muted)]">Sheet: {sh?.name}</p>
      <table className="w-full border-collapse font-mono text-xs">
        <tbody>
          {sh?.rows.map((r) => (
            <tr
              key={r.row}
              ref={r.row === row ? target : undefined}
              data-row={r.row}
              className={cx(r.row === row && "kit-highlight-row")}
            >
              <th className="border border-[var(--line)] bg-[var(--hover)] px-1.5 text-right font-normal text-[var(--muted)]">
                {r.row}
              </th>
              {r.cells.map((cell, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: spreadsheet cells are positional.
                <td key={i} className="border border-[var(--line)] px-1.5 py-0.5 whitespace-nowrap">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function TextSource({ documentId, quote }: { documentId: string; quote: string }) {
  const prepared = usePrepared(documentId);
  const mark = useRef<HTMLElement>(null);
  const parts = useMemo(() => {
    const text = prepared.data?.text ?? "";
    const words = quote.trim().split(/\s+/).map(escapeRegExp);
    if (!words.length || !words[0]) return [text];
    const match = new RegExp(words.join("\\s+"), "i").exec(text);
    if (!match) return [text];
    return [text.slice(0, match.index), match[0], text.slice(match.index + match[0].length)];
  }, [prepared.data, quote]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll again whenever the highlighted passage changes.
  useEffect(() => mark.current?.scrollIntoView({ block: "center" }), [parts]);
  if (prepared.isLoading) return <Spinner label="Opening message" />;
  return (
    <pre className="h-full overflow-auto whitespace-pre-wrap p-4 font-sans text-sm">
      {parts[0]}
      {parts.length === 3 && (
        <mark ref={mark} className="kit-highlight-text">
          {parts[1]}
        </mark>
      )}
      {parts[2]}
    </pre>
  );
}

function ReferenceSource({ rowId }: { rowId: string }) {
  const row = useReferenceRow(rowId);
  if (row.isLoading) return <Spinner label="Loading row" />;
  if (!row.data)
    return <p className="p-4 text-sm text-[var(--bad)]">The reference row could not be loaded.</p>;
  return (
    <div className="p-4">
      <p className="mb-2 text-sm font-medium">Reference row {row.data.rowNumber}</p>
      <table className="kit-highlight-row w-full text-sm">
        <tbody>
          {Object.entries(row.data.data).map(([k, v]) => (
            <tr key={k} className="border-b border-[var(--line)]">
              <th className="py-1 pr-3 text-left font-normal text-[var(--muted)]">{k}</th>
              <td className="py-1">{String(v ?? "")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Shows the document behind a value: PDF with highlight, spreadsheet grid, image, email text or reference row. */
export function SourceViewer({
  source,
  documents,
}: {
  source: SourceRef | null;
  documents: DocumentInfo[];
}) {
  if (!source) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-[var(--muted)]">
        Select a value's source chip (or press O) to see where it came from.
      </div>
    );
  }
  const doc =
    "documentId" in source ? documents.find((d) => d.id === source.documentId) : undefined;
  const header = (
    <div className="border-b border-[var(--line)] px-3 py-2 text-xs text-[var(--muted)]">
      {doc ? doc.filename : source.kind === "reference" ? "Reference data" : "Document"}
    </div>
  );
  let body: ReactElement;
  switch (source.kind) {
    case "pdf":
      body = <PdfSource documentId={source.documentId} page={source.page} quote={source.quote} />;
      break;
    case "sheet":
      body = <SheetSource documentId={source.documentId} sheet={source.sheet} row={source.row} />;
      break;
    case "text":
      body = <TextSource documentId={source.documentId} quote={source.quote} />;
      break;
    case "image":
      body = (
        <div className="h-full overflow-auto p-3">
          <img
            src={`/api/documents/${source.documentId}/content`}
            alt={doc?.filename ?? "Document image"}
            className="max-w-full"
          />
        </div>
      );
      break;
    case "reference":
      body = <ReferenceSource rowId={source.rowId} />;
      break;
  }
  return (
    <div className="flex h-full flex-col" data-testid="source-viewer" data-kind={source.kind}>
      {header}
      <div className="min-h-0 flex-1">{body}</div>
    </div>
  );
}
