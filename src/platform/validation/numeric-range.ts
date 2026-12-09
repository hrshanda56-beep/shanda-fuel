/**
 * Numeric field checks that always tell the person the allowed range (the app's D4 rule):
 * "Enter a number between {min} and {max}, for example {example}."
 * The limits come from the caller, which reads them from the same constants the server enforces.
 */

export type NumericRule = {
  min: number;
  max: number;
  /** Largest number of decimal places allowed; 0 means whole numbers only. */
  decimals: number;
  example: string;
};

const grouped = (value: number) =>
  value.toLocaleString('en-US', { maximumFractionDigits: 20, useGrouping: true });

export function rangeMessage(rule: Pick<NumericRule, 'min' | 'max' | 'example'>): string {
  return `Enter a number between ${grouped(rule.min)} and ${grouped(rule.max)}, for example ${rule.example}.`;
}

/**
 * Null when the typed text is a plain decimal number inside the range (inclusive) with no more
 * decimal places than allowed; otherwise the range message. Plain text only: no signs, commas
 * or exponents, so what is checked is exactly what is stored.
 */
export function checkNumericText(text: string, rule: NumericRule): string | null {
  // Zeros after the last real decimal change nothing ("1000.0000" is 1000), so they are ignored.
  const value = text
    .trim()
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');
  const pattern = rule.decimals > 0 ? new RegExp(`^\\d+(?:\\.\\d{1,${rule.decimals}})?$`) : /^\d+$/;
  if (!pattern.test(value)) return rangeMessage(rule);
  const number = Number(value);
  if (!Number.isFinite(number) || number < rule.min || number > rule.max) return rangeMessage(rule);
  return null;
}
