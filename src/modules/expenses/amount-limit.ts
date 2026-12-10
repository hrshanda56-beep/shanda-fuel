/** The limits on one expense amount, and the words for each way of getting it wrong. Pure. */
import { checkAmountText, type AmountSpec } from '../../platform/validation/amount-check';
import { MAX_EXPENSE_AMOUNT, MIN_EXPENSE_AMOUNT } from '../../platform/validation/limits';

/** An amount is 0.01 or more with at most two decimals. */
export const EXPENSE_AMOUNT_RANGE =
  'Enter a number of 0.01 or more, with at most 2 decimals, for example 25.50.';
/** Too much: the one message that names the top of the range. */
export const EXPENSE_TOO_LARGE_MESSAGE =
  'Enter a number between 0.01 and 1,000,000, for example 25.50.';

export const EXPENSE_AMOUNT_SPEC: AmountSpec = {
  min: MIN_EXPENSE_AMOUNT,
  max: MAX_EXPENSE_AMOUNT,
  decimals: 2,
  empty: EXPENSE_AMOUNT_RANGE,
  range: EXPENSE_AMOUNT_RANGE,
  tooLarge: EXPENSE_TOO_LARGE_MESSAGE,
  tooManyDecimals: EXPENSE_AMOUNT_RANGE,
};

/** Null when the amount spent is acceptable; otherwise the message to show under the box. */
export function checkExpenseAmount(text: string): string | null {
  return checkAmountText(text, EXPENSE_AMOUNT_SPEC);
}

/** True when the amount is above the top of the range. Used by the server on stored amounts. */
export function isOverExpenseMaximum(text: string): boolean {
  const value = Number(text.trim().replace(/,/g, ''));
  return Number.isFinite(value) && value > MAX_EXPENSE_AMOUNT;
}
