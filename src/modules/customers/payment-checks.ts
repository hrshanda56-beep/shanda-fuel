/** The check behind "Record payment". Pure: the dialog and the server run the very same code. */
import { checkAmountText, type AmountSpec } from '../../platform/validation/amount-check';
import { MAX_PAYMENT_AMOUNT, MIN_PAYMENT_AMOUNT } from '../../platform/validation/limits';

export const PAYMENT_AMOUNT_SPEC: AmountSpec = {
  min: MIN_PAYMENT_AMOUNT,
  max: MAX_PAYMENT_AMOUNT,
  decimals: 2,
  empty: 'Enter the amount received, for example 250.00.',
  range: 'Enter a number between 0.01 and 1,000,000, for example 250.00.',
  tooManyDecimals: 'Enter an amount with at most 2 decimals, for example 250.00.',
};

/** Null when the amount received is acceptable; otherwise the message to show under the box. */
export function checkPaymentAmount(text: string): string | null {
  return checkAmountText(text, PAYMENT_AMOUNT_SPEC);
}
