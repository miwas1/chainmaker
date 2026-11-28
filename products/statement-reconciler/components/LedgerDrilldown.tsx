import { useReferenceRow, useReview } from "@kit/ui";

function Row({ rowId }: { rowId: string }) {
  const row = useReferenceRow(rowId);
  if (!row.data) return null;
  const d = row.data.data as Record<string, string>;
  return (
    <tr className="border-b border-[var(--line)] last:border-0">
      <td className="py-1 pr-3 text-[var(--muted)] tabular-nums">{row.data.rowNumber}</td>
      <td className="py-1 pr-3">{d.documentNumber}</td>
      <td className="py-1 pr-3">{d.date}</td>
      <td className="py-1 pr-3">{d.type}</td>
      <td className="py-1 pr-3 text-right tabular-nums">{d.amount}</td>
      <td className="py-1">{d.status}</td>
    </tr>
  );
}

/** Custom panel: the ledger rows behind the active finding. */
export function LedgerDrilldown() {
  const { detail, activeItemId } = useReview();
  const item = detail.items.find((i) => i.id === activeItemId);
  const rowIds = [
    ...new Set((item?.sources ?? []).flatMap((s) => (s.kind === "reference" ? [s.rowId] : []))),
  ];
  if (!item) return <p className="text-sm text-[var(--muted)]">Select a finding.</p>;
  if (rowIds.length === 0)
    return <p className="text-sm text-[var(--muted)]">No ledger row is linked to this finding.</p>;
  return (
    <table className="w-full text-sm" data-testid="ledger-drilldown">
      <thead>
        <tr className="text-left text-xs text-[var(--muted)]">
          <th className="pb-1 font-medium">Row</th>
          <th className="pb-1 font-medium">Document</th>
          <th className="pb-1 font-medium">Date</th>
          <th className="pb-1 font-medium">Type</th>
          <th className="pb-1 pr-3 text-right font-medium">Amount</th>
          <th className="pb-1 font-medium">Status</th>
        </tr>
      </thead>
      <tbody>
        {rowIds.map((id) => (
          <Row key={id} rowId={id} />
        ))}
      </tbody>
    </table>
  );
}
