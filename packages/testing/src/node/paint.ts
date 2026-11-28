import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from "pdf-lib";

export interface TextStyle {
  size?: number;
  bold?: boolean;
  align?: "left" | "right";
}

/** Draws a page with a top-left origin, in points. Two backends: text PDF and scanned image. */
export interface Painter {
  readonly width: number;
  readonly height: number;
  text(x: number, y: number, value: string, style?: TextStyle): void;
  line(x1: number, y1: number, x2: number, y2: number): void;
}

export type PageLayout = (painter: Painter) => void;

const A4 = { width: 595, height: 842 };

/** Renders each layout as one page of a text PDF (real, selectable text). */
export async function renderTextPdf(pages: PageLayout[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setCreator("kit-testing");
  doc.setProducer("kit-testing");
  doc.setCreationDate(new Date("2026-01-01T00:00:00Z"));
  doc.setModificationDate(new Date("2026-01-01T00:00:00Z"));
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const layout of pages) {
    const page: PDFPage = doc.addPage([A4.width, A4.height]);
    layout({
      width: A4.width,
      height: A4.height,
      text(x, y, value, style = {}) {
        const size = style.size ?? 10;
        const font: PDFFont = style.bold ? bold : regular;
        const w = font.widthOfTextAtSize(value, size);
        const left = style.align === "right" ? x - w : x;
        page.drawText(value, { x: left, y: A4.height - y - size, size, font, color: rgb(0, 0, 0) });
      },
      line(x1, y1, x2, y2) {
        page.drawLine({
          start: { x: x1, y: A4.height - y1 },
          end: { x: x2, y: A4.height - y2 },
          thickness: 0.6,
          color: rgb(0.3, 0.3, 0.3),
        });
      },
    });
  }
  return doc.save({ useObjectStreams: false });
}

/** Deterministic pseudo-random numbers so generated fixtures are reproducible. */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ScanOptions {
  /** Pixels per point. 2 ≈ 144 dpi. */
  scale?: number;
  /** Rotation in degrees, to imitate a skewed scan. */
  skewDegrees?: number;
  /** Share of pixels to speckle with noise (0-1). */
  noise?: number;
  seed?: number;
}

function paintCanvas(layout: PageLayout, options: ScanOptions): Buffer {
  const scale = options.scale ?? 2;
  const canvas = createCanvas(Math.round(A4.width * scale), Math.round(A4.height * scale));
  const ctx: SKRSContext2D = canvas.getContext("2d");
  ctx.fillStyle = "#f7f5ef";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  if (options.skewDegrees) {
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((options.skewDegrees * Math.PI) / 180);
    ctx.translate(-canvas.width / 2, -canvas.height / 2);
  }
  ctx.scale(scale, scale);
  ctx.fillStyle = "#1a1a1a";
  ctx.strokeStyle = "#444";
  ctx.lineWidth = 0.6;
  layout({
    width: A4.width,
    height: A4.height,
    text(x, y, value, style = {}) {
      const size = style.size ?? 10;
      ctx.font = `${style.bold ? "bold " : ""}${size}px "Liberation Sans", "DejaVu Sans", sans-serif`;
      ctx.textBaseline = "top";
      ctx.textAlign = style.align === "right" ? "right" : "left";
      ctx.fillText(value, x, y);
    },
    line(x1, y1, x2, y2) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    },
  });
  ctx.restore();
  const noise = options.noise ?? 0;
  if (noise > 0) {
    const random = seededRandom(options.seed ?? 1);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < img.data.length; i += 4) {
      if (random() < noise) {
        const v = random() < 0.5 ? 60 : 235;
        img.data[i] = v;
        img.data[i + 1] = v;
        img.data[i + 2] = v;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  return canvas.toBuffer("image/png");
}

/** Renders a layout as a PNG that looks like a phone photo or scan. */
export function renderScanPng(layout: PageLayout, options: ScanOptions = {}): Uint8Array {
  return new Uint8Array(paintCanvas(layout, options));
}

/** Renders layouts as a PDF of page images with no text layer (a scanned document). */
export async function renderScannedPdf(
  pages: PageLayout[],
  options: ScanOptions = {},
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setCreator("kit-testing");
  doc.setProducer("kit-testing");
  doc.setCreationDate(new Date("2026-01-01T00:00:00Z"));
  doc.setModificationDate(new Date("2026-01-01T00:00:00Z"));
  for (const [index, layout] of pages.entries()) {
    const png = await doc.embedPng(
      paintCanvas(layout, { ...options, seed: (options.seed ?? 1) + index }),
    );
    const page = doc.addPage([A4.width, A4.height]);
    page.drawImage(png, { x: 0, y: 0, width: A4.width, height: A4.height });
  }
  return doc.save({ useObjectStreams: false });
}

/** Formats integer minor units with thousands separators, as printed on documents: 1234567 → "12,345.67". */
export function formatAmount(minor: number): string {
  const abs = Math.abs(minor);
  const int = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${int}.${String(abs % 100).padStart(2, "0")}`;
}
