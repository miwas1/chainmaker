import { type Flag, normalizeUnit, parseUnit } from "@kit/core";
import type { CatalogRow } from "./schemas";

/**
 * Ordered quantity and unit → quantity in the catalog's selling unit. Pure code: every case it
 * cannot settle becomes a blocking flag, because a misread unit ships the wrong quantity.
 */

const SYNONYMS: Record<string, string> = {
  each: "each",
  ea: "each",
  pc: "each",
  pcs: "each",
  piece: "each",
  pieces: "each",
  unit: "each",
  units: "each",
  no: "each",
  nos: "each",
  nr: "each",
  box: "box",
  boxes: "box",
  bx: "box",
  pack: "pack",
  packs: "pack",
  pk: "pack",
  pkt: "pack",
  pkts: "pack",
  packet: "pack",
  packets: "pack",
  carton: "carton",
  cartons: "carton",
  ctn: "carton",
  ctns: "carton",
  roll: "roll",
  rolls: "roll",
  rl: "roll",
  bag: "bag",
  bags: "bag",
  m: "m",
  metre: "m",
  metres: "m",
  meter: "m",
  meters: "m",
  mtr: "m",
  mtrs: "m",
  lm: "m",
  dozen: "dozen",
  doz: "dozen",
  dz: "dozen",
};

/** Units counted in metres; everything else in pieces. */
const LENGTH_UNITS = new Set(["m", "roll"]);

export interface ParsedUnit {
  /** Canonical unit name: each, box, pack, carton, roll, bag, m, dozen. */
  name: string;
  /** Pack size printed with the unit ("box of 100" → 100), if any. */
  printedSize: number | null;
}

/** "boxes of 100" → { name: "box", printedSize: 100 }; unknown words → null. */
export function parseOrderedUnit(text: string): ParsedUnit | null {
  const u = normalizeUnit(text);
  const word = u.match(/^[a-z]+/)?.[0] ?? "";
  const name =
    SYNONYMS[word] ??
    (/^\d+\s*\/\s*([a-z]+)$/.test(u) ? SYNONYMS[u.split("/")[1]?.trim() ?? ""] : undefined);
  if (!name) return null;
  if (u === word) return { name, printedSize: null };
  const parsed = parseUnit(u);
  if (parsed.ok && parsed.unit.factor > 1) return { name, printedSize: parsed.unit.factor };
  // "roll 100m", "box 100" and similar.
  const size = u.match(/(\d+)\s*(?:m|mtrs?|metres?|pcs?|ea)?$/)?.[1];
  return size ? { name, printedSize: Number(size) } : null;
}

export function catalogUnit(row: CatalogRow): ParsedUnit {
  return {
    name: SYNONYMS[normalizeUnit(row.unit)] ?? normalizeUnit(row.unit),
    printedSize: row.packSize,
  };
}

/** Whole numbers with optional thousands separators; decimals only for length units. */
export function parseOrderedQuantity(text: string | null, allowDecimal: boolean): number | null {
  const t = (text ?? "").trim();
  if (/^\d{1,3}(,\d{3})+$/.test(t)) return Number(t.replace(/,/g, ""));
  if (/^\d+$/.test(t)) return Number(t) > 0 ? Number(t) : null;
  if (allowDecimal && /^\d+\.\d{1,3}$/.test(t)) return Number(t) > 0 ? Number(t) : null;
  return null;
}

export interface Conversion {
  quantity: number | null;
  unit: string | null;
  flags: Flag[];
}

const block = (code: string, path: string, message: string): Flag => ({
  code,
  severity: "block",
  message,
  path,
});

/**
 * Converts one ordered line into catalog units. `row` is the matched catalog row (null when no
 * SKU is known yet, in which case only the quantity and unit are checked).
 */
export function convertLine(
  orderedQuantity: string | null,
  orderedUnit: string | null,
  row: CatalogRow | null,
): Conversion {
  const cat = row ? catalogUnit(row) : null;
  const length = cat ? LENGTH_UNITS.has(cat.name) : false;
  const qty = parseOrderedQuantity(orderedQuantity, length);
  const flags: Flag[] = [];
  if (qty === null)
    flags.push(
      block(
        "quantity_unclear",
        "quantity",
        `The quantity "${orderedQuantity ?? ""}" is not a clear number. Check the order.`,
      ),
    );
  if (!orderedUnit?.trim()) {
    flags.push(
      block(
        "unit_missing",
        "unit",
        "No unit is printed for this line. Confirm the unit with the order before keying it.",
      ),
    );
    return { quantity: null, unit: cat?.name ?? null, flags };
  }
  const ordered = parseOrderedUnit(orderedUnit);
  if (!ordered) {
    flags.push(
      block(
        "unit_ambiguous",
        "unit",
        `The unit "${orderedUnit}" is not one the desk recognises. Confirm it.`,
      ),
    );
    return { quantity: null, unit: cat?.name ?? null, flags };
  }
  if (!cat || qty === null) return { quantity: null, unit: cat?.name ?? null, flags };

  const size = cat.printedSize ?? 1;
  const sellUnit = cat.name;
  const label = size > 1 ? `${sellUnit} of ${size}` : sellUnit;
  const pieces = ordered.name === "dozen" ? qty * 12 : qty;
  const orderedBase = ordered.name === "dozen" ? "each" : ordered.name;

  // Same unit as the catalog.
  if (orderedBase === sellUnit) {
    if (
      ordered.printedSize !== null &&
      ordered.printedSize !== size &&
      sellUnit !== "each" &&
      sellUnit !== "m"
    )
      return {
        quantity: null,
        unit: sellUnit,
        flags: [
          ...flags,
          block(
            "pack_size_conflict",
            "unit",
            `Ordered in ${ordered.name}s of ${ordered.printedSize}, but the catalog sells ${label}. Confirm the quantity.`,
          ),
        ],
      };
    return { quantity: pieces, unit: sellUnit, flags };
  }

  // Pieces (or metres) ordered, sold in packs (or rolls): must divide exactly.
  const baseOfSell = length ? "m" : "each";
  if (orderedBase === baseOfSell && size > 1) {
    if (pieces % size !== 0)
      return {
        quantity: null,
        unit: sellUnit,
        flags: [
          ...flags,
          block(
            "pack_size_conflict",
            "quantity",
            `${pieces} ${orderedBase} is not a whole number of ${label}. Confirm the quantity.`,
          ),
        ],
      };
    return {
      quantity: pieces / size,
      unit: sellUnit,
      flags: [
        ...flags,
        {
          code: "unit_converted",
          severity: "info",
          message: `${pieces} ${orderedBase} = ${pieces / size} × ${label}.`,
          path: "quantity",
        },
      ],
    };
  }

  // Packs ordered, sold singly: only with the pack size printed on the order.
  if (
    sellUnit === baseOfSell &&
    orderedBase !== baseOfSell &&
    !LENGTH_UNITS.has(orderedBase) === !length
  ) {
    if (ordered.printedSize === null)
      return {
        quantity: null,
        unit: sellUnit,
        flags: [
          ...flags,
          block(
            "unit_ambiguous",
            "unit",
            `Ordered in ${ordered.name}s with no pack size, but the catalog sells ${sellUnit}. Confirm how many.`,
          ),
        ],
      };
    const total = qty * ordered.printedSize;
    return {
      quantity: total,
      unit: sellUnit,
      flags: [
        ...flags,
        {
          code: "unit_converted",
          severity: "info",
          message: `${qty} × ${ordered.name} of ${ordered.printedSize} = ${total} ${sellUnit}.`,
          path: "quantity",
        },
      ],
    };
  }

  return {
    quantity: null,
    unit: sellUnit,
    flags: [
      ...flags,
      block(
        "unit_ambiguous",
        "unit",
        `Ordered in ${ordered.name}, but the catalog sells ${label}. Confirm the unit.`,
      ),
    ],
  };
}
