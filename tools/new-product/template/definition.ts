import type { CheckContext, InputDefinition, ReferenceDefinition } from "@kit/core";
import { documentPrompt } from "./prompts/document";
import { type CatalogRow, CatalogRowSchema, DocumentSchema } from "./schemas";

export const inputs = {
  document: {
    label: "Document",
    accept: ["pdf", "image", "xlsx", "csv", "text"],
    many: true,
    extract: { schema: DocumentSchema, prompt: documentPrompt, tier: "balanced" },
  },
} satisfies Record<string, InputDefinition>;

export const reference = {
  catalog: {
    label: "Catalog",
    rowSchema: CatalogRowSchema,
    columns: { code: ["Code", "SKU", "Item code"], description: ["Description", "Name"] },
    key: (row: CatalogRow) => row.code,
    importFrom: ["csv", "xlsx"],
  },
} satisfies Record<string, ReferenceDefinition<CatalogRow>>;

export type Ctx = CheckContext<typeof inputs, typeof reference>;
