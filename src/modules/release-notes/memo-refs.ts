import { ExactDecimal } from '../../platform/domain/primitives';
import type { NoicMemo, NoicMemoLine } from './memo-queries';

/** The newest line for each release ref, from memos listed newest first. Cancelled memos do not count. */
export function latestByReleaseRef(memos: readonly NoicMemo[]): Map<string, NoicMemoLine> {
  const latest = new Map<string, NoicMemoLine>();
  for (const memo of memos) {
    if (memo.status === 'CANCELLED') continue;
    for (const line of [...memo.lines].reverse()) {
      const key = line.releaseRef.trim().toUpperCase();
      if (!latest.has(key)) latest.set(key, line);
    }
  }
  return latest;
}

/**
 * What the last memo left on a release ref (balance less quantity requested), offered as the new
 * balance for the person to check. Empty when nothing was left.
 */
export function balanceLeft(line: NoicMemoLine): string {
  const left = new ExactDecimal(line.currentBalanceM3).subtract(
    new ExactDecimal(line.quantityM3),
  ).value;
  return left.gt(0) ? left.toString() : '';
}

/** "380.000" reads as "380", "12.500" as "12.5". */
export function plainQuantity(value: string): string {
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;
}
