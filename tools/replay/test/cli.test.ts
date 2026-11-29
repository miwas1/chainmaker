import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import pack from "../../../packages/kit-tests/pack";
import { parseArgs, runCli } from "../src/run";

const out = () => mkdtempSync(path.join(tmpdir(), "replay-"));
type Check = (typeof pack.checks)[number];

describe("pnpm replay", () => {
  it("parses arguments and rejects bad ones", () => {
    expect(parseArgs(["--product", "p", "--tier", "balanced=google:m", "--live"])).toMatchObject({
      product: "p",
      live: true,
      tiers: { balanced: "google:m" },
    });
    expect(() => parseArgs(["--tier", "nope"])).toThrow();
  });

  it("writes report.json and report.html and exits 0 when the pass rule holds", async () => {
    const dir = out();
    const { code, files } = await runCli(
      ["--dir", "packages/kit-tests", "--case", "k01-clean-pdf", "--out", dir],
      { quiet: true },
    );
    expect(code).toBe(0);
    const report = JSON.parse(readFileSync(files?.json ?? "", "utf8"));
    expect(report.passed).toBe(true);
    expect(readFileSync(files?.html ?? "", "utf8")).toContain(
      "<title>Replay report: kit-tests</title>",
    );
  });

  it("a deliberately broken check produces wrong_unflagged values and a failing exit code", async () => {
    // Break the matcher: report every line's quantity off by one and drop the flags.
    const broken = {
      ...pack,
      checks: pack.checks.map(
        (check): Check => ({
          id: check.id,
          async run(ctx) {
            const result = await check.run(ctx);
            return {
              ...result,
              items: (result.items ?? []).map((item) => ({
                ...item,
                data: { ...item.data, quantity: (item.data.quantity ?? 0) + 1 },
                flags: [],
              })),
            };
          },
        }),
      ),
    };
    const { code, report } = await runCli(
      ["--dir", "packages/kit-tests", "--case", "k01-clean-pdf", "--out", out()],
      {
        pack: broken as never,
        quiet: true,
      },
    );
    expect(report?.totals.wrong_unflagged).toBeGreaterThan(0);
    expect(report?.criticalFailures[0]).toMatchObject({
      field: "quantity",
      bucket: "wrong_unflagged",
    });
    expect(code).toBe(1);
  });

  it("exits 2 on usage errors", async () => {
    expect((await runCli([], { quiet: true })).code).toBe(2);
    expect((await runCli(["--product", "no-such-product"], { quiet: true })).code).toBe(2);
  });
});
