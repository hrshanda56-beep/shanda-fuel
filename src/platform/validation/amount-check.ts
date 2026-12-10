/**
 * One check for a typed amount, in the order every field uses (D3):
 *   1. empty or not a number  -> the field's "empty" message
 *   2. below the minimum      -> the "range" message
 *   3. too many decimals      -> the "decimals" message
 *   4. above the maximum      -> the "range" message
 * Only the first problem is returned. Pure, so the screen and the server run the very same code.
 */

export type AmountSpec = {
  min: number;
  max: number;
  /** Most decimal places allowed. */
  decimals: number;
  empty: string;
  /** Shown for a value below the minimum and, unless `tooLarge` is set, above the maximum. */
  range: string;
  /** Optional separate wording for a value below the minimum (defaults to `range`). */
  tooSmall?: string;
  /** Optional separate wording for a value above the maximum (defaults to `range`). */
  tooLarge?: string;
  tooManyDecimals: string;
};

/** Groups thousands with commas, so a message can say "1,000,000". */
export function groupedNumber(value: number): string {
  return value.toLocaleString('en-US', { maximumFractionDigits: 20, useGrouping: true });
}

/** Null when the text is acceptable; otherwise the one message to show. Commas are ignored. */
export function checkAmountText(text: string, spec: AmountSpec): string | null {
  const plain = text.trim().replace(/,/g, '');
  if (!/^-?\d+(?:\.\d+)?$/.test(plain) && !/^-?\.\d+$/.test(plain)) return spec.empty;
  const value = Number(plain);
  if (!Number.isFinite(value)) return spec.empty;
  if (value < spec.min) return spec.tooSmall ?? spec.range;
  const places = plain.split('.')[1]?.replace(/0+$/, '').length ?? 0;
  if (places > spec.decimals) return spec.tooManyDecimals;
  if (value > spec.max) return spec.tooLarge ?? spec.range;
  return null;
}

/** The same check for places that only have a limit to enforce (an upper bound on a stored value). */
export function exceedsMaximum(text: string, max: number): boolean {
  const value = Number(text.trim().replace(/,/g, ''));
  return Number.isFinite(value) && value > max;
}
