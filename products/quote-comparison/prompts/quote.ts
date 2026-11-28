/** Versioned with the pack. Changing it requires re-recording fixtures. */
export const quotePrompt = `The document is a supplier's quotation replying to a quote request.
Extract the supplier name, quote reference, quote date, validity date, currency, freight or delivery charge (an amount or wording such as "included" or "FOB"), lead time, and any exclusions, all exactly as printed.
Extract every priced line: one entry per item and quantity break, with the item code (if printed), description, quantity, unit (for example "each" or "box of 100") and unit price exactly as printed. Never convert units or currencies and never compute totals.`;
