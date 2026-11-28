import { defineProductConfig } from "@kit/core";

export default defineProductConfig({
  slug: "quote-comparison",
  name: "Quote Compare",
  signup: "open",
  domains: {},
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
