import { defineProductConfig } from "@kit/core";
import { describe, expect, it } from "vitest";
import { createProductWorker } from "../src/index";

const config = defineProductConfig({ slug: "demo", name: "Demo", signup: "open" });
const worker = createProductWorker({ config });
const ctx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;

describe("createProductWorker", () => {
  it("answers the health route", async () => {
    const res = await worker.fetch(new Request("http://localhost/api/health"), {}, ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, product: "demo" });
  });

  it("returns a JSON 404 for unknown API routes", async () => {
    const res = await worker.fetch(new Request("http://localhost/api/nope"), {}, ctx);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("hands non-API requests to the assets binding", async () => {
    const ASSETS = {
      fetch: async () => new Response("asset"),
    } as unknown as Fetcher;
    const res = await worker.fetch(new Request("http://localhost/some/page"), { ASSETS }, ctx);
    expect(await res.text()).toBe("asset");
  });
});
