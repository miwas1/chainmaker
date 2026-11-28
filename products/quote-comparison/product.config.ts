import { defineProductConfig } from "@kit/core";

export default defineProductConfig({
  slug: "quote-comparison",
  name: "Quote Compare",
  signup: "open",
  // Placeholders: replace with your own hostnames (and in wrangler.jsonc) before deploying.
  domains: { staging: "quotes-staging.example.com", production: "quotes.example.com" },
  // Placeholder prices (minor units). Replace with real ones before going live.
  billing: {
    trial: { days: 14, limits: { runsPerPeriod: 15, pagesPerPeriod: 300, seats: 3 } },
    graceDays: 7,
    plans: [
      {
        key: "team",
        name: "Team",
        interval: "monthly",
        limits: { runsPerPeriod: 200, pagesPerPeriod: 4000, seats: 5 },
        prices: [
          { currency: "NGN", amountMinor: 7500000, provider: "paystack" },
          { currency: "USD", amountMinor: 7900, provider: "stripe" },
        ],
      },
      {
        key: "business",
        name: "Business",
        interval: "monthly",
        limits: { runsPerPeriod: 800, pagesPerPeriod: 16000, seats: 20 },
        prices: [
          { currency: "NGN", amountMinor: 20000000, provider: "paystack" },
          { currency: "USD", amountMinor: 19900, provider: "stripe" },
        ],
      },
    ],
  },
  marketing: {
    pitch:
      "Compare supplier quotes in minutes: every price normalised to your unit, currency and quantity, with freight and lead times side by side.",
    benefits: [
      "Reads quotes as PDFs, scans, spreadsheets or pasted emails, in any supplier's layout.",
      "Converts packs, units and currencies in code using your own rates, never guesses.",
      "Flags missing freight, vague lead times, unclear pack sizes, untouched quantity breaks and expired quotes.",
      "Exports a comparison workbook your team can sign off.",
    ],
  },
});
