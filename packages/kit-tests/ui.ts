import { defineUi } from "@kit/core";

export const uiManifest = defineUi({
  branding: { name: "Kit Test Desk", accent: "#0f766e", tagline: "The kit's test product." },
  nav: [
    { view: "runs", label: "Orders" },
    { view: "intake", label: "New order", roles: ["owner", "reviewer"] },
    { view: "reference", set: "catalog", label: "Catalog" },
    { view: "reference", set: "aliases", label: "Part numbers" },
    { view: "usage", label: "Usage", roles: ["owner"] },
    { view: "settings", label: "Settings", roles: ["owner"] },
  ],
  views: {
    intake: { title: "New order", inputs: ["document"], reference: ["catalog", "aliases"] },
    runs: {
      title: "Orders",
      columns: [
        "createdAt",
        "channel",
        "summary.title",
        "summary.lines",
        "summary.unknownCodes",
        "status",
      ],
    },
    review: {
      layout: "split",
      panels: [
        { type: "summary", fields: ["title", "lines", "unknownCodes"] },
        { type: "flags", title: "Needs attention" },
        {
          type: "table",
          source: "items",
          columns: [
            { path: "sku", label: "SKU" },
            { path: "code", editable: false },
            { path: "description", editable: false },
            { path: "catalogDescription", label: "Catalog description", editable: false },
            { path: "quantity", format: "number" },
            { path: "note", format: "longtext" },
          ],
        },
      ],
    },
    reference: {
      catalog: { title: "Catalog", columns: ["code", "description"] },
      aliases: { title: "Customer part numbers", columns: ["partNumber", "code"] },
    },
  },
  fields: { unknownCodes: { label: "Unknown codes" } },
});
