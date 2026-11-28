import { defineProductConfig } from "@kit/core";

/** Single source for this product's identity and domains. wrangler.jsonc must agree with it. */
export default defineProductConfig({
  slug: "statement-reconciler",
  name: "Statement Reconciler",
  signup: "open",
  // Set the real domains before deploying (docs/runbook.md, Phase 9).
  domains: {},
});
