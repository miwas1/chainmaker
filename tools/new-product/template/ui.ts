import { defineUi } from "@kit/core";

export const uiManifest = defineUi({
  branding: {
    name: "__NAME__",
    accent: "#0f766e",
    tagline: "Replace with a one-line description.",
  },
  nav: [
    { view: "runs", label: "Runs" },
    { view: "intake", label: "New run", roles: ["owner", "reviewer"] },
    { view: "reference", set: "catalog", label: "Catalog" },
    { view: "usage", label: "Usage", roles: ["owner"] },
    { view: "settings", label: "Settings", roles: ["owner"] },
  ],
  views: {
    intake: { title: "New run", inputs: ["document"], reference: ["catalog"] },
    runs: {
      title: "Runs",
      columns: ["createdAt", "summary.title", "summary.lines", "summary.unknownCodes", "status"],
    },
    review: {
      layout: "split",
      panels: [
        { type: "summary", fields: ["title", "lines", "unknownCodes"] },
        { type: "flags", title: "Needs attention" },
        {
          type: "table",
          source: "items",
          groupBy: "kind",
          columns: [
            { path: "code" },
            { path: "description" },
            { path: "quantity", format: "number" },
            { path: "catalogDescription", label: "Catalog description" },
          ],
        },
      ],
    },
    reference: { catalog: { title: "Catalog", columns: ["code", "description"] } },
  },
  fields: { unknownCodes: { label: "Unknown codes" } },
});
