import { defineProductConfig } from "@kit/core";

/** Single source for this product's identity and domains. wrangler.jsonc must agree with it. */
export default defineProductConfig({
  slug: "statement-reconciler",
  name: "Statement Reconciler",
  signup: "open",
  marketing: {
    pitch:
      "Check every supplier statement against your payables ledger in minutes, with every finding traced to the line it came from.",
    benefits: [
      "Finds missing invoices, duplicates, unposted credit notes, amount differences and payments the supplier hasn't shown.",
      "Every amount links to the exact statement line or ledger row, and anything the system is unsure of is flagged for you.",
      "Works with PDFs, scans, phone photos, Excel and CSV statements in any layout.",
      "Proves the statement balance minus the ledger balance is fully explained before you approve.",
    ],
  },
  // Set the real domains before deploying (docs/runbook.md, Phase 9).
  domains: {},
});
