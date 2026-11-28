import { describe, expect, it } from "vitest";
import { buildRequest } from "../src/commands";

const env = { ADMIN_TOKEN: "a", HUB_ADMIN_TOKEN: "h" };

describe("admin commands", () => {
  it("plan:set posts a manual plan to the product with the admin token", () => {
    const r = buildRequest(
      "plan:set",
      { product: "p", org: "org1", plan: "firm", until: "2027-03-31", note: "transfer 44" },
      env,
      { production: "app.example.com" },
    );
    expect(r.url).toBe("http://localhost:5173/api/admin/plan");
    expect(new Headers(r.init.headers).get("authorization")).toBe("Bearer a");
    expect(JSON.parse(String(r.init.body))).toEqual({
      orgId: "org1",
      planKey: "firm",
      until: "2027-03-31",
      note: "transfer 44",
    });
    expect(
      buildRequest(
        "plan:set",
        { org: "o", plan: "firm", until: "2027-03-31", note: "n", env: "production" },
        env,
        { production: "app.example.com" },
      ).url,
    ).toBe("https://app.example.com/api/admin/plan");
  });

  it("refuses live billing:sync without --confirm-live, and needs tokens", () => {
    expect(() => buildRequest("billing:sync", { product: "p", env: "live" }, env)).toThrow(
      /go-ahead/,
    );
    expect(
      buildRequest("billing:sync", { product: "p", env: "live", "confirm-live": true }, env).url,
    ).toBe("http://localhost:8787/admin/sync-plans");
    expect(() => buildRequest("billing:sync", { product: "p", env: "test" }, {})).toThrow(
      /HUB_ADMIN_TOKEN/,
    );
    expect(() =>
      buildRequest("plan:set", { org: "o", plan: "x", until: "31/03/2027", note: "n" }, env),
    ).toThrow(/date/);
  });

  it("lists undelivered events from the hub", () => {
    const r = buildRequest("events:undelivered", { "hub-url": "https://hub.example.com/" }, env);
    expect(r.url).toBe("https://hub.example.com/admin/events?status=failed%2Cparked%2Cretrying");
  });
});
