/** The check for the litres on a purchase order line. Pure: the screen and the server share it. */
import { checkAmountText, type AmountSpec } from '../../platform/validation/amount-check';
import { MAX_PO_LITRES, MIN_PO_LITRES, PO_LITRES_DECIMALS } from '../../platform/validation/limits';

export const PO_LITRES_RANGE = 'Enter litres between 1 and 100,000,000, for example 10,000.';
export const PO_LITRES_DECIMALS_MESSAGE = 'Use at most 3 decimals, for example 10,000.5.';

export const PO_LITRES_SPEC: AmountSpec = {
  min: MIN_PO_LITRES,
  max: MAX_PO_LITRES,
  decimals: PO_LITRES_DECIMALS,
  empty: PO_LITRES_RANGE,
  range: PO_LITRES_RANGE,
  tooManyDecimals: PO_LITRES_DECIMALS_MESSAGE,
};

/** Null when the litres are acceptable; otherwise the message to show. */
export function checkPoLitres(text: string): string | null {
  return checkAmountText(text, PO_LITRES_SPEC);
}
