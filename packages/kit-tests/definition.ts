import type { CheckContext, InputDefinition, ReferenceDefinition } from "@kit/core";
import { documentPrompt } from "./prompts/document";
import {
  type AliasRow,
  AliasRowSchema,
  type CatalogRow,
  CatalogRowSchema,
  DocumentSchema,
} from "./schemas";

export const inputs = {
  document: {
    label: "Order",
    accept: ["pdf", "image", "xlsx", "csv", "text"],
    many: true,
    extract: { schema: DocumentSchema, prompt: documentPrompt, tier: "balanced" },
  },
} satisfies Record<string, InputDefinition>;

export const reference = {
  catalog: {
    label: "Catalog",
    rowSchema: CatalogRowSchema,
    columns: { code: ["Code", "SKU"], description: ["Description", "Name"] },
    key: (row: CatalogRow) => row.code,
    importFrom: ["csv", "xlsx"],
  },
  aliases: {
    label: "Customer part numbers",
    rowSchema: AliasRowSchema,
    columns: { partNumber: ["Part number", "Customer part number"], code: ["Code", "SKU"] },
    key: (row: AliasRow) => row.partNumber,
    importFrom: ["csv", "xlsx"],
  },
} satisfies Record<string, ReferenceDefinition<CatalogRow> | ReferenceDefinition<AliasRow>>;

export type Ctx = CheckContext<typeof inputs, typeof reference>;
