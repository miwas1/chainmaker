/** Versioned with the pack. Changing it requires re-recording fixtures. */
export const orderPrompt = `This is a purchase order sent to an electrical and industrial distributor, as an email body or an attached document.
Extract the ordering customer, their account number and PO number if printed, the order's requested delivery date, and every ordered line.
For each line copy the part number, description, quantity and unit exactly as printed. Keep the quantity and the unit separate: "10 x boxes of 100" is quantity "10" and unit "boxes of 100".
If no unit is printed for a line, return null for the unit. Do not convert units, add up quantities or guess part numbers.
The quote for each line is the whole printed line or table row.`;
