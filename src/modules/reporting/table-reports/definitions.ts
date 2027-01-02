/**
 * Reports that are one plain table of rows for a date range and a set of stations.
 * This file is the pure part: what each report is called, which category it sits
 * under and which columns it shows. The queries live in `read.ts`.
 */
import type { ReportCategoryId } from '../catalog';
import { NOIC_MEMOS_REPORT } from './noic-memos';
import { LOGISTICS_REPORTS } from './logistics';
import { CUSTOMER_AGEING_REPORT } from './customer-ageing';
import { SALES_BY_PERIOD_REPORT } from './sales-by-period';
import { STOCK_VARIANCE_REPORT } from './stock-variance';

export type TableReportColumn = Readonly<{
  key: string;
  label: string;
  /** Numbers are right-aligned and exported unquoted; text is guarded against spreadsheet formulas. */
  kind: 'text' | 'number';
}>;

/** Extra ways a person can narrow a report, besides stations and dates. */
export const TABLE_REPORT_FILTER_KEYS = [
  'product',
  'supplier',
  'customer',
  'employee',
  'shift',
  'paymentMethod',
] as const;
export type TableReportFilterKey = (typeof TABLE_REPORT_FILTER_KEYS)[number];

export type TableReportRow = Readonly<Record<string, string | null>>;

export type TableReportDefinition = Readonly<{
  slug: string;
  title: string;
  description: string;
  category: ReportCategoryId;
  /**
   * `organisation` figures are kept for the whole organisation, not by station (ADR-017), so
   * choosing stations shows an explanation instead of figures that would not match the choice.
   */
  scope: 'station' | 'organisation';
  /** `operational` reports need only `report.view`; the rest are finance reports. */
  audience?: 'operational' | 'finance';
  /** Said on the page when there is nothing to show for the chosen dates. */
  emptyMessage: string;
  columns: readonly TableReportColumn[];
  /** Extra filters this report understands (the page shows only these). */
  filters?: readonly TableReportFilterKey[];
}>;

export const TABLE_REPORTS: readonly TableReportDefinition[] = [
  {
    slug: 'tank-dip-history',
    audience: 'operational',
    title: 'Tank dip history',
    description: 'Every tank dip reading taken, by tank and day.',
    category: 'inventory',
    scope: 'station',
    emptyMessage: 'No tank dips were recorded for these dates and stations.',
    filters: ['product'],
    columns: [
      { key: 'businessDate', label: 'Date', kind: 'text' },
      { key: 'measuredAt', label: 'Time measured (UTC)', kind: 'text' },
      { key: 'station', label: 'Station', kind: 'text' },
      { key: 'tank', label: 'Tank', kind: 'text' },
      { key: 'product', label: 'Fuel', kind: 'text' },
      { key: 'unit', label: 'Measured in', kind: 'text' },
      { key: 'physicalLitres', label: 'Quantity in tank', kind: 'number' },
      { key: 'notes', label: 'Notes', kind: 'text' },
    ],
  },
  {
    slug: 'stock-movements',
    audience: 'operational',
    title: 'Stock movement history',
    description: 'Every change to fuel stock: deliveries, sales and adjustments.',
    category: 'inventory',
    scope: 'station',
    emptyMessage: 'No stock movements were recorded for these dates and stations.',
    filters: ['product'],
    columns: [
      { key: 'businessDate', label: 'Date', kind: 'text' },
      { key: 'effectiveAt', label: 'Time (UTC)', kind: 'text' },
      { key: 'station', label: 'Station', kind: 'text' },
      { key: 'tank', label: 'Tank', kind: 'text' },
      { key: 'product', label: 'Fuel', kind: 'text' },
      { key: 'movementType', label: 'What happened', kind: 'text' },
      { key: 'unit', label: 'Measured in', kind: 'text' },
      { key: 'quantityLitres', label: 'Quantity (+ in, − out)', kind: 'number' },
      { key: 'reason', label: 'Reason', kind: 'text' },
    ],
  },
  {
    slug: 'delivery-variance',
    audience: 'operational',
    title: 'Delivery variance',
    description:
      'Quantity on the delivery note against quantity actually received, with the reason and any claim to get the loss back. The loss itself is already inside the cost of the fuel; a recovery lowers what is owed to the transport company or supplier but is not a separate profit line.',
    category: 'inventory',
    scope: 'station',
    emptyMessage: 'No confirmed deliveries were received for these dates and stations.',
    filters: ['product', 'supplier'],
    columns: [
      { key: 'businessDate', label: 'Date', kind: 'text' },
      { key: 'station', label: 'Station', kind: 'text' },
      { key: 'product', label: 'Fuel', kind: 'text' },
      { key: 'deliveryNote', label: 'Delivery note', kind: 'text' },
      { key: 'supplier', label: 'Supplier', kind: 'text' },
      { key: 'unit', label: 'Measured in', kind: 'text' },
      { key: 'noteLitres', label: 'On the note', kind: 'number' },
      { key: 'actualLitres', label: 'Received', kind: 'number' },
      { key: 'shortageExcessLitres', label: 'Short (−) / over (+)', kind: 'number' },
      { key: 'shortCompartments', label: 'Compartments short', kind: 'number' },
      { key: 'brokenSeals', label: 'Broken seals', kind: 'number' },
      { key: 'cause', label: 'Why it differed', kind: 'text' },
      { key: 'responsible', label: 'Who is responsible', kind: 'text' },
      { key: 'claim', label: 'Claim', kind: 'text' },
      { key: 'approval', label: 'Approval', kind: 'text' },
      { key: 'expectedBack', label: 'Expected back', kind: 'text' },
      { key: 'paidBack', label: 'Paid back', kind: 'text' },
      { key: 'paidBackBy', label: 'Paid back by', kind: 'text' },
    ],
  },
  NOIC_MEMOS_REPORT,
  ...LOGISTICS_REPORTS,
  {
    slug: 'expenses-detail',
    title: 'Expenses by Category',
    description: 'Every expense recognised in the period, with its category and who was paid.',
    category: 'statements',
    scope: 'station',
    emptyMessage: 'No expenses were recognised for these dates and stations.',
    columns: [
      { key: 'businessDate', label: 'Date', kind: 'text' },
      { key: 'station', label: 'Station', kind: 'text' },
      { key: 'category', label: 'Category', kind: 'text' },
      { key: 'kind', label: 'Type of cost', kind: 'text' },
      { key: 'description', label: 'What it was for', kind: 'text' },
      { key: 'payee', label: 'Paid to', kind: 'text' },
      { key: 'reference', label: 'Reference', kind: 'text' },
      { key: 'amount', label: 'Amount (USD)', kind: 'number' },
    ],
  },
  {
    slug: 'supplier-statement',
    title: 'Supplier statement',
    description: 'Invoices, credit notes and payments for each supplier, with what is still owed.',
    category: 'credit',
    scope: 'station',
    emptyMessage: 'No supplier invoices or payments were recorded for these dates.',
    filters: ['supplier'],
    columns: [
      { key: 'date', label: 'Date', kind: 'text' },
      { key: 'supplier', label: 'Supplier', kind: 'text' },
      { key: 'what', label: 'What happened', kind: 'text' },
      { key: 'amount', label: 'Owed (+) / paid (−) (USD)', kind: 'number' },
      { key: 'balance', label: 'Still owed after this (USD)', kind: 'number' },
    ],
  },
  {
    slug: 'customer-statement',
    title: 'Customer statement',
    description:
      'Fuel on account, payments and prepaid top-ups for each customer, with the balance.',
    category: 'credit',
    scope: 'organisation',
    emptyMessage: 'No customer account activity was recorded for these dates.',
    filters: ['customer'],
    columns: [
      { key: 'date', label: 'Date', kind: 'text' },
      { key: 'customer', label: 'Customer', kind: 'text' },
      { key: 'account', label: 'Account', kind: 'text' },
      { key: 'what', label: 'What happened', kind: 'text' },
      { key: 'amount', label: 'Up (+) / down (−) (USD)', kind: 'number' },
      { key: 'balance', label: 'Balance after this (USD)', kind: 'number' },
    ],
  },
  {
    slug: 'cash-custody',
    audience: 'operational',
    title: 'Cash Custody & Handovers',
    description: 'Who passed cash to whom, how much was expected, counted and what did not add up.',
    category: 'cash',
    scope: 'station',
    emptyMessage: 'No cash handovers were recorded for these dates and stations.',
    filters: ['employee'],
    columns: [
      { key: 'date', label: 'Date', kind: 'text' },
      { key: 'station', label: 'Station', kind: 'text' },
      { key: 'from', label: 'From', kind: 'text' },
      { key: 'to', label: 'To', kind: 'text' },
      { key: 'handedBy', label: 'Handed over by', kind: 'text' },
      { key: 'receivedBy', label: 'Received by', kind: 'text' },
      { key: 'expected', label: 'Expected (USD)', kind: 'number' },
      { key: 'counted', label: 'Counted (USD)', kind: 'number' },
      { key: 'difference', label: 'Short (−) / over (+) (USD)', kind: 'number' },
      { key: 'status', label: 'Status', kind: 'text' },
      { key: 'note', label: 'Note', kind: 'text' },
      { key: 'cashStatus', label: 'Where the cash is now', kind: 'text' },
      { key: 'reasonCheck', label: 'Shortage reason', kind: 'text' },
    ],
  },
  {
    slug: 'bank-deposits',
    title: 'Bank deposits',
    description: 'Cash taken to the bank, the deposit reference and whether the bank confirmed it.',
    category: 'cash',
    scope: 'station',
    emptyMessage: 'No bank deposits were recorded for these dates and stations.',
    columns: [
      { key: 'date', label: 'Date', kind: 'text' },
      { key: 'station', label: 'Station', kind: 'text' },
      { key: 'bankAccount', label: 'Bank account', kind: 'text' },
      { key: 'depositReference', label: 'Deposit reference', kind: 'text' },
      { key: 'amount', label: 'Deposited (USD)', kind: 'number' },
      { key: 'confirmed', label: 'Bank confirmed (USD)', kind: 'number' },
      { key: 'difference', label: 'Difference (USD)', kind: 'number' },
      { key: 'status', label: 'Status', kind: 'text' },
      { key: 'bankReference', label: 'Bank reference', kind: 'text' },
      { key: 'bankingStatus', label: 'Banking status', kind: 'text' },
      { key: 'missingProof', label: 'Missing proof', kind: 'text' },
    ],
  },
  {
    slug: 'daily-reconciliation',
    audience: 'operational',
    title: 'Daily reconciliation',
    description:
      'For each day and shift: who worked, expected sales against what was accounted for.',
    category: 'sales',
    scope: 'station',
    emptyMessage: 'No daily reconciliations were started for these dates and stations.',
    filters: ['shift', 'employee', 'paymentMethod'],
    columns: [
      { key: 'date', label: 'Date', kind: 'text' },
      { key: 'station', label: 'Station', kind: 'text' },
      { key: 'shift', label: 'Shift starts', kind: 'text' },
      { key: 'attendants', label: 'Attendants', kind: 'text' },
      { key: 'status', label: 'Status', kind: 'text' },
      { key: 'expected', label: 'Expected sales (USD)', kind: 'number' },
      { key: 'accounted', label: 'Accounted for (USD)', kind: 'number' },
      { key: 'difference', label: 'Short (−) / over (+) (USD)', kind: 'number' },
      { key: 'explanation', label: 'Explanation', kind: 'text' },
      { key: 'approvedOn', label: 'Approved on', kind: 'text' },
    ],
  },
  CUSTOMER_AGEING_REPORT,
  SALES_BY_PERIOD_REPORT,
  STOCK_VARIANCE_REPORT,
  {
    slug: 'sales-by-attendant',
    audience: 'operational',
    title: 'Sales by Attendant',
    description:
      'Approved sales for each attendant. A shift worked by one attendant is credited to them; a shift worked by several is shown as a shared shift.',
    category: 'sales',
    scope: 'station',
    emptyMessage: 'No approved shift reports were found for these dates and stations.',
    filters: ['shift', 'employee'],
    columns: [
      { key: 'station', label: 'Station', kind: 'text' },
      { key: 'attendant', label: 'Attendant', kind: 'text' },
      { key: 'shifts', label: 'Shifts', kind: 'number' },
      { key: 'unit', label: 'Measured in', kind: 'text' },
      { key: 'litres', label: 'Quantity sold', kind: 'number' },
      { key: 'sales', label: 'Sales (USD)', kind: 'number' },
      { key: 'accounted', label: 'Accounted for (USD)', kind: 'number' },
    ],
  },
  {
    slug: 'payment-method-breakdown',
    audience: 'operational',
    title: 'Payment method breakdown',
    description:
      'How approved sales were paid: cash, card, EcoCash, bank transfer, customer credit, prepaid and fuel given to staff, for each station.',
    category: 'sales',
    scope: 'station',
    emptyMessage: 'No approved shift reports were found for these dates and stations.',
    filters: ['shift', 'employee', 'paymentMethod'],
    columns: [
      { key: 'station', label: 'Station', kind: 'text' },
      { key: 'method', label: 'Paid by', kind: 'text' },
      { key: 'entries', label: 'Entries', kind: 'number' },
      { key: 'amount', label: 'Amount (USD)', kind: 'number' },
    ],
  },
];

export function findTableReport(slug: string): TableReportDefinition | undefined {
  return TABLE_REPORTS.find((report) => report.slug === slug);
}

/** Most rows one report returns; the page says so when the cap is reached. */
export const TABLE_REPORT_ROW_LIMIT = 5000;
