import { defineProductConfig } from "@kit/core";

/** Single source for this product's identity and domains. wrangler.jsonc must agree with it. */
export default defineProductConfig({
  slug: "email-order-desk",
  name: "Order Desk",
  signup: "open",
  // Placeholders: replace with your own hostnames (and in wrangler.jsonc) before deploying.
  domains: { staging: "orders-staging.example.com", production: "orders.example.com" },
  // Placeholder prices (minor units). Replace with real ones before going live.
  billing: {
    trial: { days: 14, limits: { runsPerPeriod: 50, pagesPerPeriod: 500, seats: 3 } },
    graceDays: 7,
    plans: [
      {
        key: "desk",
        name: "Desk",
        interval: "monthly",
        limits: { runsPerPeriod: 1500, pagesPerPeriod: 15000, seats: 10 },
        prices: [
          { currency: "NGN", amountMinor: 15000000, provider: "paystack" },
          { currency: "USD", amountMinor: 14900, provider: "stripe" },
        ],
      },
      {
        key: "branch",
        name: "Branch",
        interval: "monthly",
        limits: { runsPerPeriod: 6000, pagesPerPeriod: 60000, seats: 30 },
        prices: [
          { currency: "NGN", amountMinor: 40000000, provider: "paystack" },
          { currency: "USD", amountMinor: 39900, provider: "stripe" },
        ],
      },
    ],
  },
  marketing: {
    pitch:
      "Turn customer order emails and PDFs into draft order lines your desk checks once, instead of retyping every line.",
    benefits: [
      "Forward orders to your own address; body and attachments are read in any customer's layout.",
      "Customer part numbers map to your SKUs, and every correction is remembered for next time.",
      "Units and pack sizes are converted in code; a missing or conflicting unit always stops the line.",
      "Exports a CSV laid out for your order system's import.",
    ],
  },
});
