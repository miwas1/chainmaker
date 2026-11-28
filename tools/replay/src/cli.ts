/**
 * `pnpm replay --product <slug> [--case <id>] [--tag <t>] [--tier tier=provider:model] [--live]`
 *
 * Placeholder until Phase 3 (docs/BUILD_SPEC.md, section 11). Exits non-zero so CI never
 * mistakes the placeholder for a passing replay run.
 */
const args = process.argv.slice(2).join(" ");
console.error(`replay is not built yet (Phase 3). Arguments received: ${args || "(none)"}`);
process.exit(2);
