import { normalizeText } from "@kit/core";

/**
 * Finds which text-layer items a quote covers. Items are joined with spaces, normalised the
 * same way the server verifies quotes, and the match is mapped back to item indices.
 */
export function findQuoteItems(items: string[], quote: string): number[] {
  const target = normalizeText(quote);
  if (!target) return [];
  let joined = "";
  const ranges: { start: number; end: number }[] = [];
  for (const item of items) {
    const norm = normalizeText(item);
    if (!norm) {
      ranges.push({ start: joined.length, end: joined.length });
      continue;
    }
    if (joined) joined += " ";
    const start = joined.length;
    joined += norm;
    ranges.push({ start, end: joined.length });
  }
  const at = joined.indexOf(target);
  if (at < 0) return [];
  const end = at + target.length;
  return ranges.flatMap((r, i) => (r.end > at && r.start < end && r.end > r.start ? [i] : []));
}

export interface PdfPageView {
  pageCount: number;
  /** Renders a page into a container (canvas + text layer) and returns the text-layer spans. */
  render(
    page: number,
    container: HTMLElement,
    scale: number,
  ): Promise<{ spans: HTMLElement[]; items: string[] }>;
  destroy(): void;
}

/** Loads PDF.js lazily so screens without a PDF never pay for it. */
export async function openPdf(url: string): Promise<PdfPageView> {
  const pdfjs = await import("pdfjs-dist");
  const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const data = new Uint8Array(
    await (await fetch(url, { credentials: "same-origin" })).arrayBuffer(),
  );
  const task = pdfjs.getDocument({ data });
  const doc = await task.promise;
  return {
    pageCount: doc.numPages,
    async render(pageNumber, container, scale) {
      const page = await doc.getPage(pageNumber);
      const viewport = page.getViewport({ scale });
      container.replaceChildren();
      container.style.width = `${viewport.width}px`;
      container.style.height = `${viewport.height}px`;
      container.style.setProperty("--scale-factor", String(scale));
      const canvas = document.createElement("canvas");
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      container.appendChild(canvas);
      await page.render({ canvas, viewport: page.getViewport({ scale: scale * ratio }) }).promise;
      const textDiv = document.createElement("div");
      textDiv.className = "textLayer";
      container.appendChild(textDiv);
      const textLayer = new pdfjs.TextLayer({
        textContentSource: await page.getTextContent(),
        container: textDiv,
        viewport,
      });
      await textLayer.render();
      return { spans: textLayer.textDivs, items: textLayer.textContentItemsStr };
    },
    destroy: () => void task.destroy(),
  };
}
