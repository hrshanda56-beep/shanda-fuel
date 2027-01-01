import type { TableReportDefinition, TableReportRow } from './definitions';
import { ExactDecimal } from '../../../platform/domain/primitives';

export const NOIC_MEMOS_REPORT: TableReportDefinition = {
  slug: 'noic-memos',
  title: 'NOIC memos',
  description:
    'Fuel requested from NOIC by date, supplier and release ref, in cubic metres, with a total for each fuel. Cancelled memos are left out.',
  category: 'inventory',
  // A memo belongs to the company, not to one station.
  scope: 'organisation',
  emptyMessage: 'No NOIC memos have rows dated in this period.',
  filters: ['product', 'supplier'],
  columns: [
    { key: 'date', label: 'Date', kind: 'text' },
    { key: 'memo', label: 'Memo', kind: 'text' },
    { key: 'supplier', label: 'Supplier', kind: 'text' },
    { key: 'releaseRef', label: 'Release ref', kind: 'text' },
    { key: 'fuel', label: 'Fuel', kind: 'text' },
    { key: 'balance', label: 'Current balance (M3)', kind: 'number' },
    { key: 'quantity', label: 'Quantity requested (M3)', kind: 'number' },
    { key: 'location', label: 'Location', kind: 'text' },
  ],
};

/** The rows, then one total of the quantity requested for each fuel, added exactly. */
export function withFuelTotals(rows: readonly TableReportRow[]): TableReportRow[] {
  const totals = new Map<string, ExactDecimal>();
  for (const row of rows) {
    const fuel = row.fuel ?? '';
    const sum = totals.get(fuel) ?? new ExactDecimal('0');
    totals.set(fuel, sum.add(new ExactDecimal(row.quantity ?? '0')));
  }
  return [
    ...rows,
    ...[...totals].map(([fuel, sum]) => ({
      date: 'Total',
      memo: null,
      supplier: null,
      releaseRef: null,
      fuel,
      balance: null,
      quantity: sum.value.toFixed(3),
      location: null,
    })),
  ];
}
