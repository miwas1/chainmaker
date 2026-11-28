import {
  type CheckDefinition,
  currencyFromMarker,
  type FieldSource,
  type Flag,
  fieldSources,
  flagsForSourced,
  type ItemDraft,
  type Money,
  money,
  normalizeKey,
  normalizeName,
  parseAmount,
  parseDate,
  type ReferenceRow,
  type Sourced,
  type SourceRef,
  sumMoney,
  type Verified,
} from "@kit/core";
import type { z } from "zod";
import type { Ctx } from "./definition";
import type { LedgerRow, Mismatch, MismatchKind, StatementSchema } from "./schemas";

type DocKind = Mismatch["documentType"];
type VerifiedStatement = Verified<z.output<typeof StatementSchema>>;
type StatementLine = VerifiedStatement["lines"][number];

export type { Ctx };

interface ParsedLine {
  index: number;
  line: StatementLine;
  type: DocKind;
  reference: string | null;
  normRef: string | null;
  date: string | null;
  signed: Money | null;
  flags: Flag[];
  fieldSources: Record<string, FieldSource>;
  sources: SourceRef[];
}

interface ParsedLedgerRow {
  row: ReferenceRow<LedgerRow>;
  type: DocKind;
  normRef: string;
  date: string | null;
  signed: Money | null;
  source: SourceRef;
}

export interface StatementAnalysis {
  documentId: string;
  supplierName: string | null;
  currency: string;
  statementDate: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  opening: Money | null;
  closing: Money | null;
  lines: ParsedLine[];
  ledger: ParsedLedgerRow[];
  /** Ledger rows for this supplier dated inside the statement period. */
  inPeriod: ParsedLedgerRow[];
  ledgerBalance: Money | null;
  /** Flags that apply to every item from this statement (e.g. lines do not add up). */
  statementFlags: Flag[];
  runFlags: Flag[];
  headerSources: Record<string, FieldSource>;
}

export function docKind(value: string | null | undefined): DocKind {
  const v = normalizeKey(value ?? "");
  if (/^(INVOICE|INV|BILL|TAXINVOICE)$/.test(v)) return "invoice";
  if (/^(CREDITNOTE|CREDIT|CN|CRN|CREDITMEMO)$/.test(v)) return "credit_note";
  if (/^(PAYMENT|PMT|PAY|PAID|RECEIPT|REMITTANCE)$/.test(v)) return "payment";
  if (v === "INVOICE" || v === "CREDIT_NOTE" || v === "PAYMENT") return v.toLowerCase() as DocKind;
  return "other";
}

const sign = (type: DocKind, abs: number, printedNegative: boolean) =>
  type === "invoice"
    ? abs
    : type === "credit_note" || type === "payment"
      ? -abs
      : printedNegative
        ? -abs
        : abs;

const cache = new WeakMap<object, StatementAnalysis[]>();

/** Parses every statement and the matching ledger rows once per run; checks share the result. */
export function analyse(ctx: Ctx): StatementAnalysis[] {
  const hit = cache.get(ctx);
  if (hit) return hit;
  const ledgerAll = ctx.reference.ledger.all();
  const results: StatementAnalysis[] = [];

  for (const doc of ctx.extracted.statement) {
    const s = doc.data;
    if (!s) continue;
    const runFlags: Flag[] = [];
    const statementFlags: Flag[] = [];

    const marker = s.currency.value ?? "";
    const currency = currencyFromMarker(marker) ?? ctx.settings.currency;
    if (!currencyFromMarker(marker)) {
      runFlags.push({
        code: "currency_assumed",
        severity: "review",
        message: `${doc.filename}: the statement currency is not clear; ${currency} (your default) was used.`,
      });
    }
    const amount = (value: Sourced<string> | undefined, label: string): Money | null => {
      if (!value?.value) return null;
      const parsed = parseAmount(value.value, currency);
      if (!parsed.ok) {
        runFlags.push({
          code: "parse_ambiguous",
          severity: "block",
          message: `${doc.filename}: the ${label} could not be read as an amount.`,
        });
        return null;
      }
      return money(parsed.negative ? -parsed.minor : parsed.minor, currency);
    };
    const date = (
      value: Sourced<string> | undefined,
      label: string,
      flagIt: boolean,
    ): string | null => {
      if (!value?.value) return null;
      const parsed = parseDate(value.value, { order: ctx.settings.dateOrder });
      if (parsed.ok) return parsed.date;
      if (flagIt) {
        runFlags.push({
          code: "parse_ambiguous",
          severity: "review",
          message: `${doc.filename}: the ${label} "${parsed.reason === "ambiguous" ? "could be read two ways" : "could not be read"}".`,
        });
      }
      return null;
    };

    for (const [field, label, critical] of [
      ["supplierName", "supplier name", true],
      ["closingBalance", "closing balance", true],
      ["openingBalance", "opening balance", false],
      ["statementDate", "statement date", false],
    ] as const) {
      for (const f of flagsForSourced(s[field], { path: field, label, critical })) {
        if (f.code === "value_missing" && field === "openingBalance") continue;
        runFlags.push({ ...f, message: `${doc.filename}: ${f.message}` });
      }
    }

    const opening = amount(s.openingBalance, "opening balance");
    const closing = amount(s.closingBalance, "closing balance");
    const statementDate = date(s.statementDate, "statement date", true);

    const lines: ParsedLine[] = s.lines.map((line, index) => {
      const flags: Flag[] = [];
      const path = (f: string) => f;
      flags.push(
        ...flagsForSourced(line.reference, {
          path: path("reference"),
          label: "reference",
          critical: true,
        }),
      );
      flags.push(
        ...flagsForSourced(line.amount, {
          path: path("statementAmount"),
          label: "statement amount",
          critical: true,
        }),
      );
      let type: DocKind = line.type.value ?? "other";
      if (!line.type.value || line.type.value === "other") {
        flags.push({
          code: "line_type_unclear",
          severity: "review",
          message: "The line type (invoice, credit, payment) is not clear.",
          path: "documentType",
        });
        type = "other";
      }
      let signed: Money | null = null;
      if (line.amount.value) {
        const parsed = parseAmount(line.amount.value, currency);
        if (parsed.ok) {
          if (type === "invoice" && parsed.negative) {
            flags.push({
              code: "parse_ambiguous",
              severity: "review",
              message: "The line is labelled an invoice but printed as a credit.",
              path: "statementAmount",
            });
          }
          signed = money(sign(type, parsed.minor, parsed.negative), currency);
        } else {
          flags.push({
            code: "parse_ambiguous",
            severity: "block",
            message: "The statement amount could not be read as a number.",
            path: "statementAmount",
          });
        }
      }
      const parsedDate = line.date.value
        ? parseDate(line.date.value, { order: ctx.settings.dateOrder })
        : null;
      const ref = line.reference.value;
      const fs = fieldSources({
        reference: line.reference,
        statementAmount: line.amount,
        statementDate: line.date,
      });
      return {
        index,
        line,
        type,
        reference: ref,
        normRef: ref ? normalizeKey(ref) : null,
        date: parsedDate?.ok ? parsedDate.date : null,
        signed,
        flags,
        fieldSources: fs,
        sources: Object.values(fs).map((f) => f.source),
      };
    });

    // Statement arithmetic: opening + lines must equal closing. A gap usually means a line was
    // missed or misread, so every item from this statement gets a flag.
    if (closing) {
      const lineSum = lines.every((l) => l.signed)
        ? sumMoney(
            lines.map((l) => l.signed as Money),
            currency,
          )
        : null;
      const expected = lineSum ? lineSum.amountMinor + (opening?.amountMinor ?? 0) : null;
      if (expected === null || expected !== closing.amountMinor) {
        const flag: Flag = {
          code: "statement_does_not_add_up",
          severity: "block",
          message: `${doc.filename}: the opening balance plus the extracted lines does not equal the closing balance. A line may be missing or misread.`,
        };
        runFlags.push(flag);
        statementFlags.push({
          ...flag,
          severity: "review",
          message:
            "The statement's lines do not add up to its closing balance; check this item and look for missing lines.",
        });
      }
    }

    // Ledger rows for this supplier.
    const supplier = s.supplierName.value;
    const target = supplier ? normalizeName(supplier) : null;
    const ledger: ParsedLedgerRow[] = [];
    for (const row of ledgerAll) {
      const name = normalizeName(row.data.supplier);
      if (!target || !(name === target || name.includes(target) || target.includes(name))) continue;
      const type = docKind(row.data.type);
      const rowCurrency = row.data.currency
        ? (currencyFromMarker(row.data.currency) ?? currency)
        : currency;
      if (rowCurrency !== currency) {
        runFlags.push({
          code: "currency_mismatch",
          severity: "block",
          message: `Ledger row ${row.rowNumber} is in ${rowCurrency}, the statement is in ${currency}.`,
        });
        continue;
      }
      const parsed = parseAmount(row.data.amount, currency);
      const parsedDate = parseDate(row.data.date, { order: ctx.settings.dateOrder });
      if (!parsed.ok)
        runFlags.push({
          code: "parse_ambiguous",
          severity: "block",
          message: `Ledger row ${row.rowNumber}: the amount could not be read.`,
        });
      if (!parsedDate.ok)
        runFlags.push({
          code: "parse_ambiguous",
          severity: "review",
          message: `Ledger row ${row.rowNumber}: the date could not be read.`,
        });
      ledger.push({
        row,
        type,
        normRef: row.normKey,
        date: parsedDate.ok ? parsedDate.date : null,
        signed: parsed.ok ? money(sign(type, parsed.minor, parsed.negative), currency) : null,
        source: ctx.reference.ledger.source(row),
      });
    }
    if (target && ledger.length === 0) {
      runFlags.push({
        code: "supplier_not_in_ledger",
        severity: "block",
        message: `${doc.filename}: no ledger rows were found for "${supplier}".`,
      });
    }

    const lineDates = lines
      .map((l) => l.date)
      .filter((d): d is string => !!d)
      .sort();
    const periodStart = date(s.periodStart, "period start", false) ?? lineDates[0] ?? null;
    const periodEnd = statementDate ?? lineDates.at(-1) ?? null;
    const inPeriod = ledger.filter(
      (r) => r.date && periodStart && periodEnd && r.date >= periodStart && r.date <= periodEnd,
    );
    const upToEnd = ledger.filter((r) => !periodEnd || !r.date || r.date <= periodEnd);
    const ledgerBalance = upToEnd.every((r) => r.signed)
      ? sumMoney(
          upToEnd.map((r) => r.signed as Money),
          currency,
        )
      : null;

    results.push({
      documentId: doc.documentId,
      supplierName: supplier,
      currency,
      statementDate,
      periodStart,
      periodEnd,
      opening,
      closing,
      lines,
      ledger,
      inPeriod,
      ledgerBalance,
      statementFlags,
      runFlags,
      headerSources: fieldSources({
        supplierName: s.supplierName,
        closingBalance: s.closingBalance,
      }),
    });
  }
  cache.set(ctx, results);
  return results;
}

function item(
  kind: MismatchKind,
  a: StatementAnalysis,
  data: Omit<Mismatch, "difference"> & { difference?: Money | null },
  extra: {
    line?: ParsedLine;
    ledger?: ParsedLedgerRow;
    flags?: Flag[];
  },
): ItemDraft<Mismatch> {
  const st = data.statementAmount;
  const lg = data.ledgerAmount;
  const difference =
    data.difference !== undefined
      ? data.difference
      : st || lg
        ? money((st?.amountMinor ?? 0) - (lg?.amountMinor ?? 0), a.currency)
        : null;
  const fs: Record<string, FieldSource> = { ...(extra.line?.fieldSources ?? {}) };
  if (extra.ledger) {
    fs.ledgerAmount = { source: extra.ledger.source, status: "verified" };
    fs.ledgerDate = { source: extra.ledger.source, status: "verified" };
  }
  const flags = [...(extra.line?.flags ?? []), ...(extra.flags ?? []), ...a.statementFlags];
  if ((st === null && extra.line) || difference === null) {
    flags.push({
      code: "value_missing",
      severity: "block",
      message: "The amount is missing, so the difference cannot be computed.",
      path: "difference",
    });
  }
  return {
    kind,
    key: `${kind}:${normalizeKey(data.reference)}`,
    data: { ...data, difference },
    sources: [...(extra.line?.sources ?? []), ...(extra.ledger ? [extra.ledger.source] : [])],
    fieldSources: fs,
    flags,
  };
}

/** Statement invoices/payments vs the ledger: amount mismatches and documents missing from it. */
export const matchLinesToLedger: CheckDefinition<Ctx, Mismatch> = {
  id: "match-lines-to-ledger",
  run(ctx) {
    const items: ItemDraft<Mismatch>[] = [];
    for (const a of analyse(ctx)) {
      const seen = new Set<string>();
      for (const line of a.lines) {
        if (line.type === "credit_note") continue; // handled by findUnpostedCredits
        if (!line.normRef) {
          items.push(
            item(
              "missing_in_ledger",
              a,
              {
                reference: line.reference ?? `line ${line.index + 1}`,
                documentType: line.type,
                statementDate: line.date,
                statementAmount: line.signed,
                ledgerDate: null,
                ledgerAmount: null,
                note: "The line has no readable reference, so it could not be matched.",
              },
              { line },
            ),
          );
          continue;
        }
        if (seen.has(line.normRef)) continue; // duplicates on the statement: findDuplicateInvoices
        seen.add(line.normRef);
        const matches = a.ledger.filter((r) => r.normRef === line.normRef);
        const first = matches[0];
        if (!first) {
          items.push(
            item(
              "missing_in_ledger",
              a,
              {
                reference: line.reference ?? "",
                documentType: line.type,
                statementDate: line.date,
                statementAmount: line.signed,
                ledgerDate: null,
                ledgerAmount: null,
                note: "On the statement but not in the ledger.",
              },
              { line },
            ),
          );
          continue;
        }
        if (line.signed && first.signed && line.signed.amountMinor !== first.signed.amountMinor) {
          items.push(
            item(
              "amount_mismatch",
              a,
              {
                reference: line.reference ?? "",
                documentType: line.type,
                statementDate: line.date,
                statementAmount: line.signed,
                ledgerDate: first.date,
                ledgerAmount: first.signed,
                note: "The statement and the ledger show different amounts.",
              },
              { line, ledger: first },
            ),
          );
        }
      }
    }
    return { items };
  },
};

/** The same document listed twice on the statement, or posted twice in the ledger. */
export const findDuplicateInvoices: CheckDefinition<Ctx, Mismatch> = {
  id: "find-duplicate-invoices",
  run(ctx) {
    const items: ItemDraft<Mismatch>[] = [];
    for (const a of analyse(ctx)) {
      const byRef = new Map<string, ParsedLine[]>();
      for (const l of a.lines)
        if (l.normRef) byRef.set(l.normRef, [...(byRef.get(l.normRef) ?? []), l]);
      for (const group of byRef.values()) {
        if (group.length < 2) continue;
        const [first, ...extra] = group;
        if (!first) continue;
        for (const dup of extra) {
          const ledgerRow = a.ledger.find((r) => r.normRef === dup.normRef);
          items.push(
            item(
              "duplicate_invoice",
              a,
              {
                reference: dup.reference ?? "",
                documentType: dup.type,
                statementDate: dup.date,
                statementAmount: dup.signed,
                ledgerDate: ledgerRow?.date ?? null,
                ledgerAmount: ledgerRow?.signed ?? null,
                difference: dup.signed,
                note: "Listed more than once on the statement.",
              },
              { line: dup, ledger: ledgerRow },
            ),
          );
        }
      }
      const ledgerByRef = new Map<string, ParsedLedgerRow[]>();
      for (const r of a.ledger)
        ledgerByRef.set(r.normRef, [...(ledgerByRef.get(r.normRef) ?? []), r]);
      for (const group of ledgerByRef.values()) {
        if (group.length < 2) continue;
        const [, ...extra] = group;
        for (const dup of extra) {
          const line = a.lines.find((l) => l.normRef === dup.normRef);
          items.push(
            item(
              "duplicate_invoice",
              a,
              {
                reference: dup.row.data.documentNumber,
                documentType: dup.type,
                statementDate: line?.date ?? null,
                statementAmount: line?.signed ?? null,
                ledgerDate: dup.date,
                ledgerAmount: dup.signed,
                difference: dup.signed ? money(-dup.signed.amountMinor, a.currency) : null,
                note: `Posted more than once in the ledger (row ${dup.row.rowNumber}).`,
              },
              { ledger: dup, line: line ? { ...line, flags: [] } : undefined },
            ),
          );
        }
      }
    }
    return { items };
  },
};

/** Credit notes on the statement that the ledger does not have. */
export const findUnpostedCredits: CheckDefinition<Ctx, Mismatch> = {
  id: "find-unposted-credits",
  run(ctx) {
    const items: ItemDraft<Mismatch>[] = [];
    for (const a of analyse(ctx)) {
      for (const line of a.lines.filter((l) => l.type === "credit_note")) {
        const match = line.normRef ? a.ledger.find((r) => r.normRef === line.normRef) : undefined;
        if (match) {
          if (line.signed && match.signed && line.signed.amountMinor !== match.signed.amountMinor) {
            items.push(
              item(
                "amount_mismatch",
                a,
                {
                  reference: line.reference ?? "",
                  documentType: "credit_note",
                  statementDate: line.date,
                  statementAmount: line.signed,
                  ledgerDate: match.date,
                  ledgerAmount: match.signed,
                  note: "The credit note amount differs between statement and ledger.",
                },
                { line, ledger: match },
              ),
            );
          }
          continue;
        }
        items.push(
          item(
            "unposted_credit",
            a,
            {
              reference: line.reference ?? `line ${line.index + 1}`,
              documentType: "credit_note",
              statementDate: line.date,
              statementAmount: line.signed,
              ledgerDate: null,
              ledgerAmount: null,
              note: "Credit note on the statement with no ledger entry.",
            },
            { line },
          ),
        );
      }
    }
    return { items };
  },
};

/** Ledger documents in the statement period that the statement does not show. */
export const findLedgerOnlyItems: CheckDefinition<Ctx, Mismatch> = {
  id: "find-ledger-only-items",
  run(ctx) {
    const items: ItemDraft<Mismatch>[] = [];
    for (const a of analyse(ctx)) {
      const onStatement = new Set(a.lines.map((l) => l.normRef).filter(Boolean));
      const reported = new Set<string>();
      for (const r of a.inPeriod) {
        if (onStatement.has(r.normRef) || reported.has(r.normRef)) continue;
        reported.add(r.normRef);
        const kind: MismatchKind =
          r.type === "payment" ? "payment_not_shown" : "missing_on_statement";
        items.push(
          item(
            kind,
            a,
            {
              reference: r.row.data.documentNumber,
              documentType: r.type,
              statementDate: null,
              statementAmount: null,
              ledgerDate: r.date,
              ledgerAmount: r.signed,
              note:
                kind === "payment_not_shown"
                  ? "Payment in the ledger that the statement does not reflect."
                  : "In the ledger for this period but not on the statement.",
            },
            { ledger: r },
          ),
        );
      }
    }
    return { items };
  },
};

/** Summary and the total check: the items must explain statement minus ledger exactly. */
export function summarize(ctx: Ctx, items: ItemDraft<Mismatch>[]) {
  const analyses = analyse(ctx);
  const a = analyses[0];
  const flags: Flag[] = analyses.flatMap((x) => x.runFlags);
  if (!a) {
    return {
      summary: {
        supplierName: null,
        statementDate: null,
        currency: null,
        statementBalance: null,
        ledgerBalance: null,
        difference: null,
        explained: null,
        unexplained: null,
        mismatchCount: items.length,
        statementCount: 0,
      },
      flags: [
        ...flags,
        {
          code: "no_statement",
          severity: "block" as const,
          message: "No statement could be read.",
        },
      ],
    };
  }
  const difference =
    a.closing && a.ledgerBalance
      ? money(a.closing.amountMinor - a.ledgerBalance.amountMinor, a.currency)
      : null;
  const own = items.filter(
    (i) =>
      i.sources?.some((s) => "documentId" in s && s.documentId === a.documentId) ||
      !i.sources?.some((s) => "documentId" in s),
  );
  const explained = own.every((i) => i.data.difference)
    ? sumMoney(
        own.map((i) => i.data.difference as Money),
        a.currency,
      )
    : null;
  const unexplained =
    difference && explained
      ? money(difference.amountMinor - explained.amountMinor, a.currency)
      : null;
  if (unexplained?.amountMinor !== 0) {
    flags.push({
      code: "total_mismatch",
      severity: "block",
      message: unexplained
        ? "The items found do not fully explain the difference between the statement and the ledger."
        : "The difference between the statement and the ledger could not be computed.",
    });
  }
  return {
    summary: {
      supplierName: a.supplierName,
      statementDate: a.statementDate,
      currency: a.currency,
      statementBalance: a.closing,
      ledgerBalance: a.ledgerBalance,
      difference,
      explained,
      unexplained,
      mismatchCount: items.length,
      statementCount: analyses.length,
    },
    flags,
  };
}
