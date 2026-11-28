import type { Bucket, CaseReport, ReplayReport, ScoredValue } from "./types";
import { BUCKETS } from "./types";

const esc = (value: unknown) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(4)}`;

function show(value: unknown): string {
  if (value === undefined) return "—";
  if (value && typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function sourceText(v: ScoredValue): string {
  return v.sources
    .map((s) => {
      if (s.kind === "pdf") return `PDF p.${s.page}: “${s.quote}”`;
      if (s.kind === "sheet") return `${s.sheet} row ${s.row}`;
      if (s.kind === "reference") return `reference row ${s.rowNumber ?? s.rowId}`;
      if (s.kind === "image") return `image p.${s.page ?? 1}`;
      return `text: “${s.quote}”`;
    })
    .join("; ");
}

const BUCKET_LABEL: Record<Bucket, string> = {
  correct: "Correct",
  wrong_flagged: "Wrong, flagged",
  wrong_unflagged: "Wrong, NOT flagged",
  abstained: "Abstained",
  missed_flagged: "Missed, flagged",
  missed_unflagged: "Missed, NOT flagged",
  extra: "Extra",
};

function caseRow(c: CaseReport): string {
  const cells = BUCKETS.map(
    (b) =>
      `<td class="n ${c.counts[b] && (b === "wrong_unflagged" || b === "missed_unflagged") ? "bad" : ""}">${c.counts[b]}</td>`,
  ).join("");
  const rows = c.values
    .map(
      (v) =>
        `<tr class="${v.bucket}"><td>${esc(v.key)}</td><td>${esc(v.field)}</td><td>${esc(BUCKET_LABEL[v.bucket])}</td><td>${esc(v.expectedText ?? show(v.expected))}</td><td>${esc(v.producedText ?? show(v.produced))}</td><td>${esc(v.sourceStatus ?? "")}</td><td>${esc(sourceText(v))}</td><td>${esc(v.flags.map((f) => `${f.severity}: ${f.code}`).join(", "))}</td></tr>`,
    )
    .join("");
  const runFlags = c.runFlags
    .map((f) => `<li>${esc(f.severity)}: ${esc(f.code)} — ${esc(f.message)}</li>`)
    .join("");
  return `<tr class="case ${c.passed ? "pass" : "fail"}"><td>${c.passed ? "PASS" : "FAIL"}</td><td>${esc(c.id)}</td><td>${esc(c.tags.join(", "))}</td>${cells}<td class="n">${usd(c.costMicroUsd)}</td><td class="n">${(c.wallMs / 1000).toFixed(1)}s</td></tr>
<tr class="detail"><td colspan="${BUCKETS.length + 5}"><details><summary>${c.values.length} values, ${c.itemCount} items produced, ${c.expectedItemCount} expected${c.failures.length ? ` — ${esc(c.failures.join("; "))}` : ""}${c.error ? ` — error: ${esc(c.error)}` : ""}</summary>
${runFlags ? `<p>Run flags:</p><ul>${runFlags}</ul>` : ""}
<table class="values"><thead><tr><th>Item</th><th>Field</th><th>Result</th><th>Expected</th><th>Produced</th><th>Source</th><th>Where</th><th>Flags</th></tr></thead><tbody>${rows}</tbody></table></details></td></tr>`;
}

/** A self-contained HTML report for a buyer: summary first, then one expandable row per case. */
export function renderHtmlReport(report: ReplayReport): string {
  const t = report.totals;
  const critical = report.criticalFailures
    .map(
      (v) =>
        `<li>${esc(v.key)} / ${esc(v.field)}: expected ${esc(v.expectedText ?? show(v.expected))}, got ${esc(v.producedText ?? show(v.produced))} — ${esc(sourceText(v))}</li>`,
    )
    .join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Replay report: ${esc(report.product)}</title>
<style>
:root{--bg:#fff;--fg:#1d2433;--muted:#5b6475;--line:#d9dde5;--good:#0f7a4a;--bad:#b42318;--warn:#a15c00}
@media (prefers-color-scheme:dark){:root{--bg:#12151c;--fg:#e6e9ef;--muted:#9aa3b2;--line:#2b3140;--good:#43c08a;--bad:#ff6b5e;--warn:#f0a43a}}
body{font:14px/1.45 system-ui,sans-serif;background:var(--bg);color:var(--fg);margin:24px;max-width:1400px}
h1{font-size:22px;margin:0 0 4px}.muted{color:var(--muted)}
.verdict{font-size:18px;font-weight:600;margin:16px 0}.verdict.pass{color:var(--good)}.verdict.fail{color:var(--bad)}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin:16px 0}
.kpi{border:1px solid var(--line);border-radius:8px;padding:10px 12px}.kpi b{display:block;font-size:20px}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}
td.n{text-align:right;font-variant-numeric:tabular-nums}.bad{color:var(--bad);font-weight:700}
tr.case.fail td:first-child{color:var(--bad);font-weight:700}tr.case.pass td:first-child{color:var(--good);font-weight:700}
tr.detail>td{padding:0 8px 8px}details summary{cursor:pointer;color:var(--muted)}
table.values{font-size:12px;margin-top:6px}tr.wrong_unflagged td,tr.missed_unflagged td{color:var(--bad)}tr.wrong_flagged td,tr.abstained td{color:var(--warn)}
</style></head><body>
<h1>Replay report: ${esc(report.product)}</h1>
<div class="muted">Pack ${esc(report.packVersion)} · ${esc(report.mode)} model responses · ${esc(report.createdAt)} · ${report.cases.length} cases</div>
<div class="verdict ${report.passed ? "pass" : "fail"}">${report.passed ? "PASS" : "FAIL"}: pass rule is at most ${report.passRule.wrongUnflagged} wrong value(s) and ${report.passRule.missedUnflagged} missed value(s) without a flag${report.passRule.maxAbstentionRate !== undefined ? `, abstention at most ${pct(report.passRule.maxAbstentionRate)}` : ""}.</div>
<div class="kpis">
<div class="kpi"><span class="muted">Wrong, not flagged</span><b class="${t.wrong_unflagged ? "bad" : ""}">${t.wrong_unflagged}</b></div>
<div class="kpi"><span class="muted">Missed, not flagged</span><b class="${t.missed_unflagged ? "bad" : ""}">${t.missed_unflagged}</b></div>
<div class="kpi"><span class="muted">Accuracy</span><b>${pct(report.rates.accuracy)}</b></div>
<div class="kpi"><span class="muted">Abstention rate</span><b>${pct(report.rates.abstention)}</b></div>
<div class="kpi"><span class="muted">Over-flagging rate</span><b>${pct(report.rates.overFlagging)}</b></div>
<div class="kpi"><span class="muted">Values with a verified source</span><b>${pct(report.rates.verifiedSourceShare)}</b></div>
<div class="kpi"><span class="muted">Model cost (all cases)</span><b>${usd(report.costMicroUsd)}</b></div>
<div class="kpi"><span class="muted">Wall time</span><b>${(report.wallMs / 1000).toFixed(1)}s</b></div>
</div>
${critical ? `<h2>Wrong or missing values presented as fine</h2><ul>${critical}</ul>` : ""}
<h2>Cases</h2>
<table><thead><tr><th></th><th>Case</th><th>Tags</th>${BUCKETS.map((b) => `<th class="n">${esc(BUCKET_LABEL[b])}</th>`).join("")}<th class="n">Cost</th><th class="n">Time</th></tr></thead>
<tbody>${report.cases.map(caseRow).join("")}</tbody></table>
</body></html>
`;
}
