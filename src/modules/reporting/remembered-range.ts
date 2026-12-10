/**
 * The date range a person last chose on a report, kept for the rest of their browser session so the
 * next report opens on the same dates instead of snapping back to this month. Only the period and
 * the custom dates are kept (never stations). Pure helpers over a `Storage`, so they test without a
 * browser.
 */
import {
  DEFAULT_REPORT_PERIOD,
  isReportPeriod,
  isValidDateOnly,
  type ReportPeriod,
} from './period';

export type RememberedRange = Readonly<{ period: ReportPeriod; from: string; to: string }>;

export const rememberedRangeKey = (tenantId: string): string => `shanda.report-range.${tenantId}`;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function rememberRange(store: Store, tenantId: string, range: RememberedRange): void {
  try {
    store.setItem(rememberedRangeKey(tenantId), JSON.stringify(range));
  } catch {
    // Storage can be full or blocked; the range simply is not remembered.
  }
}

export function recallRange(store: Store, tenantId: string): RememberedRange | null {
  try {
    const raw = store.getItem(rememberedRangeKey(tenantId));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<RememberedRange>;
    if (!isReportPeriod(value.period)) return null;
    const from = typeof value.from === 'string' ? value.from : '';
    const to = typeof value.to === 'string' ? value.to : '';
    if (value.period === 'custom' && !(isValidDateOnly(from) && isValidDateOnly(to))) return null;
    return { period: value.period, from, to };
  } catch {
    return null;
  }
}

/** True when the address already says which dates to show, so nothing remembered is applied. */
export function addressChoosesRange(params: Pick<URLSearchParams, 'has'>): boolean {
  return params.has('period') || params.has('from') || params.has('to');
}

/** Whether a remembered range differs from what a bare address shows (the default period). */
export function worthApplying(range: RememberedRange | null): range is RememberedRange {
  return range !== null && !(range.period === DEFAULT_REPORT_PERIOD);
}
