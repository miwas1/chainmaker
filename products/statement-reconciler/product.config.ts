import { defineProductConfig } from "@kit/core";

/** Single source for this product's identity and domains. wrangler.jsonc must agree with it. */
export default defineProductConfig({
  slug: "statement-reconciler",
  name: "Statement Reconciler",
  signup: "open",
  // Placeholder prices (minor units). Replace with real ones before going live.
  billing: {
    trial: { days: 14, limits: { runsPerPeriod: 20, pagesPerPeriod: 400, seats: 3 } },
    graceDays: 7,
    plans: [
      {
        key: "firm",
        name: "Firm",
        interval: "monthly",
        limits: { runsPerPeriod: 300, pagesPerPeriod: 6000, seats: 5 },
        prices: [
          { currency: "NGN", amountMinor: 10000000, provider: "paystack" },
          { currency: "USD", amountMinor: 9900, provider: "stripe" },
        ],
      },
      {
        key: "practice",
        name: "Practice",
        interval: "monthly",
        limits: { runsPerPeriod: 1000, pagesPerPeriod: 20000, seats: 15 },
        prices: [
          { currency: "NGN", amountMinor: 25000000, provider: "paystack" },
          { currency: "USD", amountMinor: 24900, provider: "stripe" },
        ],
      },
    ],
    oneOff: [
      {
        key: "pilot",
        name: "Paid pilot",
        prices: [{ currency: "NGN", amountMinor: 50000000, provider: "paystack" }],
        grants: { plan: "firm", days: 30 },
      },
    ],
  },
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
  // Placeholders: replace with your own hostnames (and in wrangler.jsonc) before deploying.
  domains: { staging: "reconcile-staging.example.com", production: "reconcile.example.com" },
});
