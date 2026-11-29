import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AnyPack } from "@kit/core";
import type { ReplayReport, Scorer } from "@kit/evals";
import { runReplay, writeReport } from "@kit/evals/node";
import type { LlmEnv, ModelDriver, TierOverrides } from "@kit/llm";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

export interface CliArgs {
  product: string;
  caseId?: string;
  tag?: string;
  tiers: TierOverrides;
  live: boolean;
  out?: string;
  includePrivate: boolean;
  /** A product folder outside products/ (the kit's own test product). */
  dir?: string;
}

const USAGE =
  "Usage: pnpm replay (--product <slug> | --dir <path>) [--case <id>] [--tag <t>] [--tier balanced=provider:model] [--live] [--out <dir>] [--include-private]";

export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { product: "", tiers: {}, live: false, includePrivate: false };
  const valueFlags = new Set(["--product", "--dir", "--case", "--tag", "--tier", "--out"]);
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i] ?? "";
    if (flag === "--") continue;
    if (flag === "--live") {
      args.live = true;
      continue;
    }
    if (flag === "--include-private") {
      args.includePrivate = true;
      continue;
    }
    if (!valueFlags.has(flag)) throw new Error(`Unknown option ${flag}`);
    const value = argv[++i];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (flag === "--product") args.product = value;
    else if (flag === "--dir") args.dir = value;
    else if (flag === "--case") args.caseId = value;
    else if (flag === "--tag") args.tag = value;
    else if (flag === "--out") args.out = value;
    else {
      const [tier, model] = value.split("=");
      if (!tier || !model || !["fast", "balanced", "deep"].includes(tier)) {
        throw new Error("--tier takes tier=provider:model, e.g. balanced=google:<model>");
      }
      (args.tiers as Record<string, string>)[tier] = model;
    }
  }
  if (!args.product && !args.dir) throw new Error("--product <slug> or --dir <path> is required");
  if (!args.product && args.dir) args.product = path.basename(path.resolve(args.dir));
  return args;
}

export interface RunOverrides {
  pack?: AnyPack;
  scorer?: Scorer;
  driver?: ModelDriver;
  env?: LlmEnv;
  quiet?: boolean;
}

/** Runs the replay set; returns the report, where it was written, and the exit code. */
export async function runCli(
  argv: string[],
  overrides: RunOverrides = {},
): Promise<{ code: number; report?: ReplayReport; files?: { json: string; html: string } }> {
  let args: CliArgs;
  try {
    args = parseArgs(argv);
  } catch (error) {
    if (!overrides.quiet) {
      console.error((error as Error).message);
      console.error(USAGE);
    }
    return { code: 2 };
  }
  const productDir = args.dir
    ? path.resolve(repoRoot, args.dir)
    : path.join(repoRoot, "products", args.product);
  if (!existsSync(path.join(productDir, "pack.ts"))) {
    if (!overrides.quiet) console.error(`No product at ${path.relative(repoRoot, productDir)}`);
    return { code: 2 };
  }
  const pack =
    overrides.pack ??
    ((await import(path.join(productDir, "pack.ts"))) as { default: AnyPack }).default;
  const scorer =
    overrides.scorer ??
    ((await import(path.join(productDir, "scorer.ts"))) as { default: Scorer }).default;
  const log = overrides.quiet ? () => {} : (line: string) => console.log(line);
  log(`Replaying ${args.product} (${args.live ? "live model calls" : "recorded responses"})`);
  const report = await runReplay({
    pack,
    scorer,
    productDir,
    mode: args.live ? "live" : "replay",
    tierOverrides: args.tiers,
    filter: { caseId: args.caseId, tag: args.tag, includePrivate: args.includePrivate },
    env: overrides.env,
    driver: overrides.driver,
    onCase: (c) => {
      const verdict = c.passed ? "PASS" : "FAIL";
      const detail = c.error
        ? `error: ${c.error}`
        : `correct ${c.counts.correct}, wrong-flagged ${c.counts.wrong_flagged}, WRONG-UNFLAGGED ${c.counts.wrong_unflagged}, abstained ${c.counts.abstained}, MISSED-UNFLAGGED ${c.counts.missed_unflagged}, extra ${c.counts.extra}`;
      log(
        `  ${verdict}  ${c.id.padEnd(36)} ${detail}  $${(c.costMicroUsd / 1e6).toFixed(4)}  ${(c.wallMs / 1000).toFixed(1)}s`,
      );
    },
  });
  const stamp = report.createdAt.replace(/[:.]/g, "-");
  const outDir = args.out ? path.resolve(args.out) : path.join(productDir, "replay-reports", stamp);
  const files = writeReport(report, outDir);
  log(
    `${report.passed ? "PASSED" : "FAILED"}: ${report.cases.length} cases, wrong-unflagged ${report.totals.wrong_unflagged}, missed-unflagged ${report.totals.missed_unflagged}, abstention ${(report.rates.abstention * 100).toFixed(1)}%`,
  );
  log(`Report: ${path.relative(process.cwd(), files.html)}`);
  return { code: report.passed ? 0 : 1, report, files };
}
