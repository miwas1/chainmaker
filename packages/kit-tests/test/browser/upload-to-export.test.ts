import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../..");
const caseDir = path.join(root, "fixtures/cases/k01-clean-pdf");
const port = 5300 + Math.floor(Math.random() * 200);
const base = `http://localhost:${port}`;
let server: ChildProcess;
let browser: Browser;
let state: string;

async function waitForServer() {
  for (let i = 0; i < 240; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("dev server did not start");
}

beforeAll(async () => {
  state = mkdtempSync(path.join(tmpdir(), "kit-browser-"));
  execFileSync(
    "pnpm",
    [
      "exec",
      "wrangler",
      "d1",
      "migrations",
      "apply",
      "kit-tests",
      "--local",
      "--persist-to",
      state,
    ],
    { cwd: root, stdio: "ignore" },
  );
  server = spawn("pnpm", ["exec", "vite", "dev", "--port", String(port), "--strictPort"], {
    cwd: root,
    env: { ...process.env, KIT_PERSIST_DIR: state },
    stdio: "ignore",
    detached: true,
  });
  await waitForServer();
  browser = await chromium.launch(
    process.env.PLAYWRIGHT_CHROMIUM_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
      : {},
  );
});

afterAll(async () => {
  await browser?.close();
  if (server?.pid) process.kill(-server.pid, "SIGTERM");
  rmSync(state, { recursive: true, force: true });
});

async function press(page: Page, ...keys: string[]) {
  for (const key of keys) {
    await page.keyboard.press(key);
    await page.waitForTimeout(150);
  }
}

describe("the kit in a browser", () => {
  it("signs up, imports reference data, uploads a PDF, reviews with the keyboard only and exports", async () => {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    // Public home page, then sign up (creates the user and their organisation).
    await page.goto(base);
    await page.getByTestId("benefits").waitFor();
    await page.getByRole("link", { name: "Start free trial" }).first().click();
    await page.getByLabel("Your name").fill("Ada Reviewer");
    await page.getByLabel("Work email").fill(`ada-${Date.now()}@example.test`);
    await page.getByLabel("Password (10+ characters)").fill("a long enough password");
    await page.getByLabel("Organisation name").fill("Ada Supplies");
    await page.getByRole("button", { name: "Create account" }).click();
    await page.getByRole("heading", { name: "Orders" }).waitFor();

    // Reference data
    for (const set of ["catalog", "aliases"]) {
      await page.goto(`${base}/reference/${set}`);
      await page
        .getByTestId("reference-file")
        .setInputFiles(path.join(caseDir, `reference/${set}.csv`));
      await page.getByRole("button", { name: "Import" }).click();
      await page.getByText(/Imported version 1/).waitFor();
    }

    // Intake
    await page.goto(`${base}/new`);
    await page
      .getByTestId("input-document")
      .setInputFiles(path.join(caseDir, "inputs/order-ord-1.pdf"));
    await page.getByRole("button", { name: "Start" }).click();
    await page.waitForURL(/\/runs\//);
    await page.getByTestId("items-table").waitFor({ timeout: 60_000 });

    // The first item's source opens with the quote highlighted on the PDF page.
    await page.locator(".kit-pdf-page .kit-highlight").first().waitFor({ timeout: 30_000 });
    expect(await page.getByTestId("pdf-page").textContent()).toContain("Page 1");

    // Keyboard only from here: help overlay, move, edit, approve, approve run, export.
    await press(page, "?");
    await page.getByRole("dialog", { name: "Keyboard shortcuts" }).waitFor();
    await press(page, "Escape", "j", "k", "e");
    const editor = page.locator("[data-item-id] input").first();
    await editor.waitFor();
    await editor.fill("SKU-300");
    await press(page, "Enter");
    await page.getByText("Gadget blue").waitFor();
    await press(page, "a", "a");
    await page.getByTestId("review-progress").getByText("2 of 2 reviewed").waitFor();
    await press(page, "Control+Enter");
    await page
      .getByRole("button", { name: /^Export / })
      .first()
      .waitFor();
    const download = page.waitForEvent("download");
    await press(page, "x");
    const file = await (await download).path();
    const csv = readFileSync(file, "utf8");
    expect(csv).toContain("SKU");
    expect(csv).toContain("SKU-300");
    expect(csv.split("\r\n").filter(Boolean).length).toBe(3);
    expect(errors).toEqual([]);
  });
});
