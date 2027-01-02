/**
 * The Logistics reports: S-ORDs, release notes, what transporters are owed and fuel sent straight
 * to customers. Pure definitions and totals; the queries are in `logistics-read.ts`. All belong to
 * the company rather than one station, so they are read for the whole organisation (ADR-017).
 */
import { ExactDecimal } from '../../../platform/domain/primitives';
import type { TableReportDefinition, TableReportRow } from './definitions';

const text = (key: string, label: string) => ({ key, label, kind: 'text' as const });
const number = (key: string, label: string) => ({ key, label, kind: 'number' as const });

export const LOGISTICS_REPORTS: readonly TableReportDefinition[] = [
  {
    slug: 'sord-balances',
    title: 'S-ORD numbers',
    description:
      'Fuel NOIC released by S-ORD number, supplier and depot, with what release notes have taken and what is left.',
    category: 'logistics',
    scope: 'organisation',
    emptyMessage: 'No S-ORD numbers are dated in this period.',
    columns: [
      text('date', 'Date'),
      text('sord', 'S-ORD number'),
      text('memo', 'Memo'),
      text('supplier', 'Supplier'),
      text('depot', 'Depot'),
      text('fuel', 'Fuel'),
      number('released', 'Litres released'),
      number('drawn', 'Litres taken'),
      number('left', 'Litres left'),
    ],
  },
  {
    slug: 'release-note-register',
    title: 'Release notes issued',
    description: 'Every issued release note, with its depot, truck, driver, S-ORD and quantity.',
    category: 'logistics',
    scope: 'organisation',
    emptyMessage: 'No release notes were issued in this period.',
    columns: [
      text('date', 'Date'),
      text('note', 'Release note'),
      text('depot', 'Depot'),
      text('truck', 'Truck registration'),
      text('transporter', 'Transporter'),
      text('driver', 'Driver'),
      text('sord', 'S-ORD number'),
      text('fuel', 'Fuel'),
      number('quantity', 'Quantity'),
      text('unit', 'Measured in'),
    ],
  },
  {
    slug: 'transport-charges',
    title: 'Transport charges',
    description:
      'Every load carried, its charge on the litres received, shorts taken off and what to pay, with a total for each transporter. A blank charge means no price or no received litres yet.',
    category: 'logistics',
    scope: 'organisation',
    emptyMessage: 'No loads with a transporter are dated in this period.',
    columns: [
      text('date', 'Date'),
      text('transporter', 'Transporter'),
      text('destination', 'Going to'),
      text('deliveryNote', 'Delivery note'),
      number('loaded', 'Litres loaded'),
      number('received', 'Litres received'),
      number('rate', 'Price per litre'),
      number('charge', 'Transport charge'),
      number('shorts', 'Shorts / losses'),
      number('payable', 'To pay'),
    ],
  },
  {
    slug: 'customer-deliveries',
    title: 'Customer deliveries',
    description: 'Fuel sent straight to customers: who, where, from which supplier and depot.',
    category: 'logistics',
    scope: 'organisation',
    emptyMessage: 'No customer deliveries are dated in this period.',
    columns: [
      text('date', 'Date'),
      text('deliveryNote', 'Delivery note'),
      text('customer', 'Customer'),
      text('destination', 'Going to'),
      text('supplier', 'Supplier'),
      text('depot', 'Depot'),
      text('sord', 'S-ORD number'),
      text('fuel', 'Fuel'),
      number('loaded', 'Litres loaded'),
      number('delivered', 'Litres delivered'),
      text('transporter', 'Transporter'),
      text('truck', 'Truck registration'),
      text('driver', 'Driver'),
    ],
  },
];

/**
 * The rows, then one total row for each value of `groupBy`, adding the `sum` columns exactly.
 * A total row says "Total" in the date column and carries the group's name.
 */
export function withTotals(
  rows: readonly TableReportRow[],
  groupBy: string,
  sum: Readonly<Record<string, number>>,
): TableReportRow[] {
  const groups = new Map<string, Record<string, ExactDecimal>>();
  for (const row of rows) {
    const name = row[groupBy] ?? '';
    const totals = groups.get(name) ?? {};
    for (const key of Object.keys(sum)) {
      const value = row[key];
      if (value) totals[key] = (totals[key] ?? new ExactDecimal('0')).add(new ExactDecimal(value));
    }
    groups.set(name, totals);
  }
  const blank: Record<string, string | null> = Object.fromEntries(
    Object.keys(rows[0] ?? {}).map((key) => [key, null]),
  );
  return [
    ...rows,
    ...[...groups].map(([name, totals]) => ({
      ...blank,
      date: 'Total',
      [groupBy]: name,
      ...Object.fromEntries(
        Object.entries(sum).map(([key, decimals]) => [
          key,
          totals[key] ? totals[key].value.toFixed(decimals) : null,
        ]),
      ),
    })),
  ];
}
