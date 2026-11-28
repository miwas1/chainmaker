/** Versioned with the pack. Changing it requires re-recording fixtures. */
export const requestPrompt = `The document is a quote request (RFQ) a buyer sent to suppliers.
Extract the request reference, request date and every requested item: item code, description, the unit the buyer wants prices in, and all requested quantity tiers exactly as printed (for example "100 / 500 / 1000"). The quote for each item is the whole printed line.`;
