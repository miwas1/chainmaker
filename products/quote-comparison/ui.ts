import { defineUi } from "@kit/core";

export const uiManifest = defineUi({
  branding: {
    name: "Quote Compare",
    accent: "#4338ca",
    tagline: "Supplier quotes normalised to your units, currency and quantities, side by side.",
  },
  nav: [
    { view: "runs", label: "Comparisons" },
    { view: "intake", label: "New comparison", roles: ["owner", "reviewer"] },
    { view: "reference", set: "rates", label: "Currency rates" },
    { view: "reference", set: "units", label: "Units" },
    { view: "usage", label: "Usage", roles: ["owner"] },
    { view: "settings", label: "Settings", roles: ["owner"] },
  ],
  views: {
    intake: {
      title: "New comparison",
      inputs: ["request", "quote"],
      reference: ["rates", "units"],
      help: "Upload your quote request and every supplier reply (PDF, scan, spreadsheet or the email saved as text).",
    },
    runs: {
      title: "Comparisons",
      columns: [
        "createdAt",
        "summary.requestReference",
        "summary.suppliers",
        "summary.lines",
        "summary.cellsNeedingReview",
        "status",
      ],
    },
    review: {
      layout: "split",
      panels: [
        {
          type: "summary",
          fields: ["requestReference", "baseCurrency", "suppliers", "lines", "cellsNeedingReview"],
        },
        {
          type: "compare",
          title: "Landed cost per unit",
          groupBy: "line",
          rows: "tier",
          columns: "supplier",
          value: "landedUnitCost",
          format: "money",
          best: "min",
        },
        { type: "flags", title: "Needs attention" },
        {
          type: "table",
          title: "All quoted prices",
          source: "items",
          groupBy: "line",
          columns: [
            { path: "supplier" },
            { path: "tier" },
            { path: "quotedPrice", label: "Quoted price", format: "money" },
            { path: "quotedUnit", label: "Quoted unit" },
            { path: "unitPrice", label: "Unit price (base)", format: "money" },
            { path: "freightPerUnit", label: "Freight / unit", format: "money" },
            { path: "landedUnitCost", label: "Landed / unit", format: "money" },
            { path: "leadTimeDays", label: "Lead time (days)", format: "number" },
            { path: "validUntil", label: "Valid until", format: "date" },
            { path: "exclusions", format: "longtext" },
          ],
        },
      ],
    },
    reference: {
      rates: { title: "Currency rates (base currency per unit)", columns: ["currency", "rate"] },
      units: { title: "Unit conversions", columns: ["unit", "baseUnit", "factor"] },
    },
  },
  fields: {
    requestReference: { label: "Request" },
    baseCurrency: { label: "Compared in" },
    cellsNeedingReview: { label: "Prices needing review" },
    line: { label: "Item" },
    tier: { label: "Quantity" },
  },
});
