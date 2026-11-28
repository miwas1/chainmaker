import { defineUi } from "@kit/core";

/** The order desk's interface, rendered by @kit/ui. Paths are checked against the schemas. */
export const uiManifest = defineUi({
  branding: {
    name: "Order Desk",
    accent: "#1d4ed8",
    tagline:
      "Customer orders from email and PDFs, drafted into lines your team checks and keys once.",
  },
  nav: [
    { view: "runs", label: "Orders" },
    { view: "intake", label: "New order", roles: ["owner", "reviewer"] },
    { view: "reference", set: "catalog", label: "Catalog" },
    { view: "reference", set: "customers", label: "Customers" },
    { view: "reference", set: "aliases", label: "Part numbers" },
    { view: "usage", label: "Usage", roles: ["owner"] },
    { view: "settings", label: "Settings", roles: ["owner"] },
  ],
  views: {
    intake: {
      title: "New order",
      inputs: ["order"],
      reference: ["catalog", "customers", "aliases"],
      help: "Upload the order email (saved as text) and any attached PO. Orders sent to your intake address arrive here by themselves.",
    },
    runs: {
      title: "Orders",
      columns: [
        "createdAt",
        "channel",
        "summary.customer",
        "summary.poNumber",
        "summary.lines",
        "summary.needsReview",
        "status",
      ],
    },
    review: {
      layout: "split",
      panels: [
        { type: "summary", fields: ["customer", "account", "poNumber", "lines", "needsReview"] },
        { type: "flags", title: "Needs attention" },
        {
          type: "table",
          title: "Draft order lines",
          source: "items",
          columns: [
            { path: "line", label: "#", editable: false },
            { path: "partNumber", label: "Their part no.", editable: false },
            { path: "description", label: "Their description", editable: false },
            { path: "sku", label: "SKU" },
            { path: "catalogDescription", label: "Our description", editable: false },
            { path: "quantity", label: "Qty", format: "number" },
            { path: "unit", label: "Unit" },
            { path: "orderedQuantity", label: "Ordered", editable: false },
            { path: "orderedUnit", label: "Ordered unit", editable: false },
            { path: "requestedDate", label: "Required by", format: "date" },
          ],
        },
      ],
    },
    reference: {
      catalog: { title: "Product catalog", columns: ["sku", "description", "unit", "packSize"] },
      customers: { title: "Customers", columns: ["account", "name", "emails"] },
      aliases: { title: "Customer part numbers", columns: ["customer", "partNumber", "sku"] },
    },
  },
  fields: {
    needsReview: { label: "Lines to check" },
    poNumber: { label: "PO number" },
    account: { label: "Account" },
    requestedDate: { format: "date" },
  },
});
