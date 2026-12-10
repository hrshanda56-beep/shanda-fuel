import { addDays, subtractMonths } from '@/modules/reporting/period';
import { exact, sumExact } from '@/modules/reporting/domain';
import { combineQuantityUnits, type CombinedUnit } from '@/design-system/formatters';
import { formatTileMoney, formatTileQuantity } from '@/modules/reporting/format';
import { compareProducts } from '@/platform/domain/product-order';

/**
 * Presentation helpers for the dashboard. Every figure is summed with exact
 * decimals from posted (approved) report rows; nothing is estimated, and a
 * missing day stays missing instead of becoming zero.
 */

export type DailyRow = Readonly<{
  reportDate: string;
  stationId: string;
  litresSold: string;
  /** What the fuel sold that day is measured in; MIXED when litres and kilograms were both sold. */
  unit?: CombinedUnit;
  salesValue: string;
  cashVariance: string;
  customerCreditEvidence: string;
  prepaidEvidence: string;
  /** Approved reconciliations behind the row; empty when the row only carries
   *  collections, deposits, settlements, deliveries or dips for that day. */
  reconciliationIds: readonly string[];
}>;

export type DailyTotals = Readonly<{
  stationCount: number;
  salesValue: string;
  litresSold: string;
  unit: CombinedUnit;
  cashVariance: string;
  accountSales: string;
}>;

/**
 * Totals from approved reconciliations only. The daily report also returns
 * rows for days that only have collections, deposits, settlements, deliveries
 * or tank dips, with sales filled in as "0"; those rows are not approved
 * figures and are ignored. Null when nothing is approved, so tiles show "—".
 * Stock variance is not summed: the report's dip variance is not tied to an
 * approved reconciliation and cannot tell "no dip" from a zero variance.
 */
export function dailyTotals(rows: readonly DailyRow[]): DailyTotals | null {
  const approved = rows.filter((row) => (row.reconciliationIds ?? []).length > 0);
  if (approved.length === 0) return null;
  return {
    stationCount: new Set(approved.map((row) => row.stationId)).size,
    salesValue: sumExact(approved.map((row) => row.salesValue)),
    litresSold: sumExact(approved.map((row) => row.litresSold)),
    unit: combineQuantityUnits(approved.map((row) => row.unit)),
    cashVariance: sumExact(approved.map((row) => row.cashVariance)),
    accountSales: sumExact(
      approved.flatMap((row) => [row.customerCreditEvidence, row.prepaidEvidence]),
    ),
  };
}

export const CHART_RANGES = ['7D', '30D', '90D', '12M'] as const;
export type ChartRange = (typeof CHART_RANGES)[number];

type Bucket = { key: string; label: string; from: string; to: string };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function dayLabel(date: string): string {
  const [, month, day] = date.split('-');
  return `${Number(day)} ${MONTHS[Number(month) - 1] ?? ''}`;
}

/**
 * Inclusive date range and buckets for a chart range ending on `today`:
 * 7D and 30D by business day, 90D by 7-day week, 12M by calendar month.
 */
export function chartBuckets(
  range: ChartRange,
  today: string,
): {
  fromDate: string;
  toDate: string;
  buckets: Bucket[];
} {
  if (range === '12M') {
    const fromDate = addDays(subtractMonths(today, 12), 1);
    const buckets: Bucket[] = [];
    let cursor = `${fromDate.slice(0, 7)}-01`;
    while (cursor <= today) {
      const next = subtractMonths(cursor, -1);
      const [year, month] = cursor.split('-');
      buckets.push({
        key: cursor.slice(0, 7),
        label: `${MONTHS[Number(month) - 1] ?? ''} ${year?.slice(2)}`,
        from: cursor < fromDate ? fromDate : cursor,
        to: addDays(next, -1) > today ? today : addDays(next, -1),
      });
      cursor = next;
    }
    return { fromDate, toDate: today, buckets };
  }
  const days = range === '7D' ? 7 : range === '30D' ? 30 : 91;
  const step = range === '90D' ? 7 : 1;
  const fromDate = addDays(today, -(days - 1));
  const buckets: Bucket[] = [];
  for (let offset = 0; offset < days; offset += step) {
    const from = addDays(fromDate, offset);
    const to = addDays(from, step - 1);
    buckets.push({
      key: from,
      label: step === 1 ? dayLabel(from) : `w/c ${dayLabel(from)}`,
      from,
      to,
    });
  }
  return { fromDate, toDate: today, buckets };
}

export type SalesRow = Readonly<{
  businessDate: string;
  productName: string;
  /** Ordering only: Diesel, then Petrol/Blend, then Gas (product-order.ts). */
  productKind?: string | null;
  productDisplayOrder?: number | null;
  litres: string;
  unit?: 'LITRES' | 'KILOGRAMS';
}>;

/** Distinct product names in the shared fuel order, not alphabetical. */
function orderedProductNames(rows: readonly SalesRow[]): string[] {
  const byName = new Map<string, SalesRow>();
  for (const row of rows) if (!byName.has(row.productName)) byName.set(row.productName, row);
  return [...byName.values()]
    .sort((a, b) =>
      compareProducts(
        { name: a.productName, kind: a.productKind, displayOrder: a.productDisplayOrder },
        { name: b.productName, kind: b.productKind, displayOrder: b.productDisplayOrder },
      ),
    )
    .map((row) => row.productName);
}

export type LitresPoint = Readonly<{
  label: string;
  /** Inclusive business dates the point covers (one day, a week or a month). */
  from: string;
  to: string;
  /** Exact total litres, or null when no approved report covers the bucket. */
  litres: string | null;
  /** The unit the total is in: litres, unless every fuel in the range is sold in kilograms. */
  unit: 'LITRES' | 'KILOGRAMS';
  products: readonly { name: string; litres: string; unit: 'LITRES' | 'KILOGRAMS' }[];
}>;

/** The unit a chart is drawn in: kilograms only when every fuel in the range is sold in kilograms. */
export function chartUnit(rows: readonly SalesRow[]): 'LITRES' | 'KILOGRAMS' {
  return rows.length > 0 && rows.every((row) => row.unit === 'KILOGRAMS') ? 'KILOGRAMS' : 'LITRES';
}

function rowUnit(row: SalesRow): 'LITRES' | 'KILOGRAMS' {
  return row.unit === 'KILOGRAMS' ? 'KILOGRAMS' : 'LITRES';
}

/**
 * Quantity per bucket, split by product name exactly as configured. The total adds up only the
 * fuels measured in the chart's unit, because litres and kilograms cannot be added together; each
 * fuel is still listed in its own unit.
 */
export function litresSeries(rows: readonly SalesRow[], buckets: readonly Bucket[]): LitresPoint[] {
  const unit = chartUnit(rows);
  return buckets.map((bucket) => {
    const inside = rows.filter(
      (row) => row.businessDate >= bucket.from && row.businessDate <= bucket.to,
    );
    if (inside.length === 0) {
      return {
        label: bucket.label,
        from: bucket.from,
        to: bucket.to,
        litres: null,
        unit,
        products: [],
      };
    }
    const names = orderedProductNames(inside);
    return {
      label: bucket.label,
      from: bucket.from,
      to: bucket.to,
      // A day with only fuel in the other unit has no figure in this chart's unit, which is not zero.
      litres: inside.some((row) => rowUnit(row) === unit)
        ? sumExact(inside.filter((row) => rowUnit(row) === unit).map((row) => row.litres))
        : null,
      unit,
      products: names.map((name) => {
        const own = inside.filter((row) => row.productName === name);
        return {
          name,
          litres: sumExact(own.map((row) => row.litres)),
          unit: own[0] ? rowUnit(own[0]) : 'LITRES',
        };
      }),
    };
  });
}

/** Range total per product, for the line under the chart. */
export function productTotals(
  rows: readonly SalesRow[],
): { name: string; litres: string; unit: 'LITRES' | 'KILOGRAMS' }[] {
  const names = orderedProductNames(rows);
  return names.map((name) => {
    const own = rows.filter((row) => row.productName === name);
    return {
      name,
      litres: sumExact(own.map((row) => row.litres)),
      unit: own[0] ? rowUnit(own[0]) : 'LITRES',
    };
  });
}

/** Plotting needs a number; the label and tooltip keep the exact string. */
export function plotValue(litres: string | null): number | null {
  return litres === null ? null : exact(litres).value.toNumber();
}

/** Signed tile wording: zero is "no variance", never a coloured warning. */
export function varianceTone(value: string): 'none' | 'over' | 'short' {
  const decimal = exact(value).value;
  if (decimal.isZero()) return 'none';
  return decimal.isNegative() ? 'short' : 'over';
}

/** "($30.85)" short / "+$2.00" over / "$0.00" none: a shortage is in brackets, never a minus. */
export function signedMoney(value: string): string {
  const tone = varianceTone(value);
  const amount = formatTileMoney(exact(value).value.abs().toFixed());
  if (tone === 'none') return amount;
  return tone === 'short' ? `(${amount})` : `+${amount}`;
}

/** "(12 L)" short / "+4 kg" over / "0 L" none. A mix of litre and kilogram fuels has no single figure. */
export function signedLitres(value: string, unit?: CombinedUnit): string {
  if (unit === 'MIXED') return 'Mixed units';
  const tone = varianceTone(value);
  const amount = formatTileQuantity(exact(value).value.abs().toFixed(), unit);
  if (tone === 'none') return amount;
  return tone === 'short' ? `(${amount})` : `+${amount}`;
}

/** Evenly spaced axis labels, always including the first and last. */
export function axisLabels(labels: readonly string[], count = 6): string[] {
  if (labels.length <= count) return [...labels];
  return Array.from(
    { length: count },
    (_, i) => labels[Math.round((i * (labels.length - 1)) / (count - 1))] ?? '',
  );
}

/**
 * Width, in characters, that a figure needs on one line: its longest word,
 * at least 6. The card sizes the figure from this so a value such as
 * "$2,096.72" may wrap at the space but the number itself is never split.
 */
export function figureChars(value: string): number {
  return Math.max(6, ...value.split(/\s+/).map((word) => word.length));
}

export type ChartTable = Readonly<{
  /** Product names exactly as configured, in a stable order. */
  products: readonly string[];
  /** The unit each product is measured in, in the same order as `products`. */
  productUnits: readonly ('LITRES' | 'KILOGRAMS')[];
  /** The unit the period totals are in. */
  unit: 'LITRES' | 'KILOGRAMS';
  rows: readonly Readonly<{
    from: string;
    to: string;
    /** Exact total litres, or null when no approved report covers the period. */
    total: string | null;
    /** Exact quantity per product; null when the product has no approved row. */
    byProduct: readonly (string | null)[];
  }>[];
}>;

/**
 * The chart as a table, from the same points: one row per period. A period
 * without an approved report keeps a null total (shown as unavailable), and
 * a product without a row in an approved period stays null, never zero.
 */
export function chartTable(points: readonly LitresPoint[]): ChartTable {
  const products = [
    ...new Set(points.flatMap((point) => point.products.map((product) => product.name))),
  ].sort();
  return {
    products,
    productUnits: products.map(
      (name) =>
        points.flatMap((point) => point.products).find((product) => product.name === name)?.unit ??
        'LITRES',
    ),
    unit: points[0]?.unit ?? 'LITRES',
    rows: points.map((point) => ({
      from: point.from,
      to: point.to,
      total: point.litres,
      byProduct: products.map(
        (name) => point.products.find((product) => product.name === name)?.litres ?? null,
      ),
    })),
  };
}
