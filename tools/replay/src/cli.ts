/**
 * pnpm replay --product <slug> [--case <id>] [--tag <t>] [--tier balanced=provider:model] [--live]
 *
 * Runs a product's replay cases through the same pipeline functions as production, scores them
 * and writes report.json + report.html. Exits non-zero when the pass rule fails.
 */
import { runCli } from "./run";

const { code } = await runCli(process.argv.slice(2));
process.exit(code);
