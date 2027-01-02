/**
 * The upper and lower limits for typed amounts. One place: the screens and the server both import
 * these, so a limit can never be changed in one and forgotten in the other.
 */

/** A payment received from a customer: 0.01 to 1,000,000.00, two decimals. */
export const MIN_PAYMENT_AMOUNT = 0.01;
export const MAX_PAYMENT_AMOUNT = 1_000_000;

/** One expense: 0.01 to 1,000,000.00, two decimals. */
export const MIN_EXPENSE_AMOUNT = 0.01;
export const MAX_EXPENSE_AMOUNT = 1_000_000;

/** Litres on a purchase order: 1 to 100,000,000, up to three decimals. */
export const MIN_PO_LITRES = 1;
export const MAX_PO_LITRES = 100_000_000;
export const PO_LITRES_DECIMALS = 3;

/** Any other money input without a limit of its own. */
export const MIN_MONEY_INPUT_DEFAULT = 0.01;
export const MAX_MONEY_INPUT_DEFAULT = 1_000_000;
