/**
 * pnpm smoke --product <slug> --url <base URL> [--pay manual|fake|skip] [--case <id>]
 *
 * The staging smoke test (docs/runbook.md): signs up a new user and org, imports reference
 * data, uploads one of the product's own synthetic fixture cases, waits for review, approves,
 * exports and downloads, then pays in test mode. With --pay manual it prints the provider's
 * checkout link for you to complete with a test card and waits for the plan to turn active.
 * It never uses real customer data. On staging the run calls the models (a few cents).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { AnyPack } from "@kit/core";
import { loadCases } from "@kit/evals/node";
import { createTestClient } from "@kit/testing";

const root = path.resolve(import.meta.dirname, "../../..");
const { values } = parseArgs({
  options: {
    product: { type: "string" },
    url: { type: "string" },
    pay: { type: "string", default: "manual" },
    case: { type: "string" },
    email: { type: "string" },
  },
});
if (!values.product || !values.url) {
  console.log(
    "Usage: pnpm smoke --product <slug> --url <base URL> [--pay manual|fake|skip] [--case <id>] [--email <address>]",
  );
  process.exit(1);
}
const base = values.url.replace(/\/+$/, "");
const productDir = path.join(root, "products", values.product);
const pack = (await import(pathToFileURL(path.join(productDir, "pack.ts")).href))
  .default as AnyPack;
const config = (await import(pathToFileURL(path.join(productDir, "product.config.ts")).href))
  .default as {
  billing?: { plans: { key: string; prices: { currency: string }[] }[] };
};
const cases = loadCases(productDir, pack, { caseId: values.case });
const chosen = values.case ? cases[0] : (cases.find((c) => c.tags.includes("clean")) ?? cases[0]);
if (!chosen) throw new Error("no fixture case found");

const client = createTestClient((url, init) => fetch(url, { ...init, redirect: "manual" }), {
  origin: base,
});
let failed = false;
const step = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
  process.stdout.write(`• ${name} … `);
  try {
    const out = await fn();
    console.log("ok");
    return out;
  } catch (error) {
    failed = true;
    console.log(`FAILED: ${(error as Error).message}`);
    throw error;
  }
};
const expectStatus = async (res: Response, ...ok: number[]) => {
  if (!ok.includes(res.status))
    throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res;
};
const fileOf = (p: string) => ({ name: path.basename(p), bytes: new Uint8Array(readFileSync(p)) });

try {
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const email = values.email ?? `smoke+${stamp}@example.com`;
  const session = await step(`sign up ${email} and create an org`, () =>
    client.signUpWithOrg(email, `Smoke ${stamp}`),
  );
  await step("open the app", async () => expectStatus(await client.call("/app", { session }), 200));
  for (const [set, file] of Object.entries(chosen.reference))
    await step(`import reference ${set}`, async () =>
      expectStatus(
        await client.upload(`/reference/${set}`, { file: [fileOf(file)] }, session),
        201,
      ),
    );
  const fields: Record<string, { name: string; bytes: Uint8Array }[]> = {};
  for (const input of chosen.inputs)
    fields[input.kind] = [...(fields[input.kind] ?? []), fileOf(input.path)];
  const runId = await step(`upload case ${chosen.id}`, async () => {
    const res = await expectStatus(await client.upload("/runs", fields, session), 201);
    return ((await res.json()) as { id: string }).id;
  });
  const detail = await step("wait for review", async () => {
    const d = await client.waitForRun<{
      run: { status: string };
      canApprove: boolean;
      items: unknown[];
    }>(runId, session);
    if (d.run.status !== "in_review" && d.run.status !== "ready_for_review")
      throw new Error(`run is ${d.run.status}`);
    return d;
  });
  console.log(`  ${detail.items.length} items to review`);
  await step("approve", async () =>
    expectStatus(await client.call(`/runs/${runId}/approve`, { ...client.json({}), session }), 200),
  );
  await step("export and download", async () => {
    const res = await expectStatus(
      await client.call(`/runs/${runId}/exports`, { ...client.json({}), session }),
      201,
    );
    const file = await expectStatus(
      await client.call(`/exports/${((await res.json()) as { id: string }).id}`, { session }),
      200,
    );
    if ((await file.arrayBuffer()).byteLength === 0) throw new Error("empty export");
  });

  const plan = config.billing?.plans[0];
  if (values.pay !== "skip" && plan) {
    const currency = plan.prices[0]?.currency ?? "USD";
    const checkout = await step(`start checkout for ${plan.key} in ${currency}`, async () => {
      const res = await expectStatus(
        await client.call("/billing/checkout", {
          ...client.json({ planKey: plan.key, currency }),
          session,
        }),
        201,
      );
      return (await res.json()) as { url: string; reference: string };
    });
    if (values.pay === "fake") {
      await step("pay on the fake checkout page", async () =>
        expectStatus(
          await fetch(checkout.url, {
            method: "POST",
            body: new URLSearchParams({ outcome: "paid" }),
            redirect: "manual",
          }),
          303,
        ),
      );
    } else {
      console.log(
        `\n  Open this link, pay with the provider's test card, then come back:\n  ${checkout.url}\n`,
      );
    }
    await step("wait for the plan to turn active", async () => {
      for (let i = 0; i < (values.pay === "fake" ? 20 : 120); i++) {
        await client.call(`/billing/return?reference=${checkout.reference}`, { session });
        const b = (await (await client.call("/billing", { session })).json()) as {
          plan: { status: string };
        };
        if (b.plan.status === "active") return;
        await new Promise((r) => setTimeout(r, 5000));
      }
      throw new Error("the plan did not turn active");
    });
  }
  console.log("\nSmoke test passed.");
} catch {
  console.log("\nSmoke test failed.");
}
process.exit(failed ? 1 : 0);
