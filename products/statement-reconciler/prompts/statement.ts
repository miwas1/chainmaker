/** Versioned with the pack (pack.ts `version`). Changing it requires re-recording fixtures. */
export const statementPrompt = `The document is a supplier statement of account sent to one of our clients.
Extract:
- supplierName: the company that issued the statement.
- statementDate, periodStart: dates exactly as printed.
- currency: the currency code or symbol as printed (for example "NGN", "USD", "£").
- openingBalance and closingBalance: exactly as printed.
- lines: every transaction line (invoices, credit notes, payments) in the order printed. For each line copy the date, reference number, description and amount exactly as printed, and classify its type. If credits are shown in a separate column, give the amount from that column and type credit_note or payment.
For each line, the quote is the whole printed line. Skip headers, balance-forward lines and totals.`;
