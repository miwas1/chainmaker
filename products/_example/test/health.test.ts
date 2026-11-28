import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// Runs inside the Workers runtime (workerd) via @cloudflare/vitest-plugin.
describe("_example worker", () => {
  it("serves GET /api/health", async () => {
    const res = await exports.default.fetch("http://localhost/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, product: "example" });
  });

  it("returns a JSON 404 for unknown API routes", async () => {
    const res = await exports.default.fetch("http://localhost/api/missing");
    expect(res.status).toBe(404);
  });
});
