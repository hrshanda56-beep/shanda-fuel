import { checkAmountText, type AmountSpec } from '../../platform/validation/amount-check';
import { moneyLimitMessage } from '../../platform/validation/money-limit';
import { MAX_MONEY_INPUT_DEFAULT } from '../../platform/validation/limits';
import { checkNumericText, type NumericRule } from '../../platform/validation/numeric-range';
import { phoneError } from '../../platform/validation/phone';
import {
  CREDIT_DAYS_MAX,
  CREDIT_DAYS_MIN,
  CREDIT_LIMIT_DECIMALS,
  CREDIT_LIMIT_MAX,
  CREDIT_LIMIT_MIN,
  duplicateCustomerMessage,
  plainCustomerName,
} from './limits';

export const CREDIT_LIMIT_RULE: NumericRule = {
  min: CREDIT_LIMIT_MIN,
  max: CREDIT_LIMIT_MAX,
  decimals: CREDIT_LIMIT_DECIMALS,
  example: '1000',
};
/** The credit limit, checked in the order every amount is (empty, too small, decimals, too large). */
export const CREDIT_LIMIT_SPEC: AmountSpec = {
  min: CREDIT_LIMIT_MIN,
  max: CREDIT_LIMIT_MAX,
  decimals: CREDIT_LIMIT_DECIMALS,
  empty: 'Enter the credit limit, for example 1000.',
  range: 'Enter a number between 1 and 1,000,000, for example 1000.',
  tooManyDecimals: 'Enter an amount with at most 2 decimals, for example 1000.00.',
};

/** Null when the credit limit is acceptable; otherwise the one message to show. No commas. */
export function checkCreditLimit(text: string): string | null {
  if (text.includes(',')) return CREDIT_LIMIT_SPEC.empty;
  return checkAmountText(text, CREDIT_LIMIT_SPEC);
}

export const CREDIT_DAYS_RULE: NumericRule = {
  min: CREDIT_DAYS_MIN,
  max: CREDIT_DAYS_MAX,
  decimals: 0,
  example: '30',
};

/** The checks behind the "Add a customer" guide. Pure, so they are tested alone. Keys are element ids. */

export type Errors = Record<string, string>;
export type CustomerKind = 'CREDIT' | 'PREPAID_VALUE' | 'PREPAID_LITRES' | 'STAFF';

const POSITIVE_MONEY = /^(?!0+(?:\.0+)?$)\d{1,16}(?:\.\d{1,2})?$/;

export type ExistingCustomer = { name: string; href: string };

/** The customer already holding this name (ignoring case and extra spaces), if any. */
export function findDuplicateCustomer(
  name: string,
  existing: readonly ExistingCustomer[],
): ExistingCustomer | undefined {
  const wanted = plainCustomerName(name);
  if (!wanted) return undefined;
  return existing.find((other) => plainCustomerName(other.name) === wanted);
}

export function checkCustomerName(
  kind: CustomerKind | '',
  name: string,
  staffName: string,
  existing: readonly ExistingCustomer[] = [],
): Errors {
  if (kind === 'STAFF') {
    return staffName.trim() ? {} : { 'add-customer-staff': 'Enter the staff member’s name.' };
  }
  if (!name.trim()) return { 'add-customer-name': 'Enter the customer’s name.' };
  const duplicate = findDuplicateCustomer(name, existing);
  return duplicate ? { 'add-customer-name': duplicateCustomerMessage(duplicate.name) } : {};
}

/** The phone number is optional; anything typed must pass the shared phone rule. */
export function checkCustomerPhone(phone: string): Errors {
  const message = phoneError(phone);
  return message ? { 'add-customer-phone': message } : {};
}

/** Credit and staff accounts need a limit; credit may also have a usual number of days to pay. */
export function checkCustomerTerms(kind: CustomerKind | '', limit: string, days: string): Errors {
  const errors: Errors = {};
  if (kind === 'STAFF' && !POSITIVE_MONEY.test(limit.trim())) {
    errors['add-customer-limit'] =
      'Enter the monthly limit in US dollars, for example 60 or 60.50.';
  } else if (kind === 'STAFF' && Number(limit.trim()) > MAX_MONEY_INPUT_DEFAULT) {
    errors['add-customer-limit'] = moneyLimitMessage('60');
  }
  if (kind === 'CREDIT') {
    const problem = checkCreditLimit(limit);
    if (problem) errors['add-customer-limit'] = problem;
  }
  if (kind === 'CREDIT' && days.trim()) {
    const problem = checkNumericText(days, CREDIT_DAYS_RULE);
    if (problem) errors['add-customer-days'] = problem;
  }
  return errors;
}

/** True when the chosen kind has terms to ask for. */
export function kindNeedsTerms(kind: CustomerKind | ''): boolean {
  return kind === 'CREDIT' || kind === 'STAFF';
}
