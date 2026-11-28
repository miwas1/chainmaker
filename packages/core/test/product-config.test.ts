import { describe, expect, it } from "vitest";
import { defineProductConfig, mailFrom } from "../src/index";

describe("defineProductConfig", () => {
  it("fills defaults for a minimal config", () => {
    const config = defineProductConfig({ slug: "demo", name: "Demo", signup: "open" });
    expect(config.domains).toEqual({});
    expect(config.mail).toEqual({ fromLocalPart: "no-reply", intakeSubdomain: "in" });
  });

  it("derives the sender address from the environment's domain", () => {
    const config = defineProductConfig({
      slug: "demo",
      name: "Demo",
      signup: "invite",
      domains: { production: "demo.example.com" },
    });
    expect(mailFrom(config, "production")).toBe("no-reply@demo.example.com");
    expect(mailFrom(config, "staging")).toBeUndefined();
  });

  it("rejects an invalid slug, hostname and unknown keys, listing every problem", () => {
    expect(() =>
      defineProductConfig({
        slug: "Bad_Slug",
        name: "Demo",
        signup: "open",
        domains: { production: "https://demo.example.com/" },
        // @ts-expect-error unknown keys are rejected
        extra: true,
      }),
    ).toThrow(/slug[\s\S]*domains\.production[\s\S]*Unrecognized key/);
  });
});
