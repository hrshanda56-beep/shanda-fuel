/** Rules for typed-in fields on sales documents. Shared by the screens and the server. */

export const EMAIL_MESSAGE = 'Enter a valid email address, like name@example.com.';
export const EXPIRY_MESSAGE = "Expiry date can't be before the issue date.";
export const PHONE_MESSAGE = 'Enter a valid phone number.';
export const DAYS_MESSAGE = 'Enter a whole number of days from 1 to 365.';

/** Empty is fine (the field is optional); anything typed must look like an email address. */
export function isValidEmail(value: string): boolean {
  const text = value.trim();
  if (!text) return true;
  return /^[^\s@,;<>()[\]\\"]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(
    text,
  );
}

/** Empty is fine; otherwise digits, spaces and + - ( ) only, with 7 to 15 digits. */
export function isValidPhone(value: string): boolean {
  const text = value.trim();
  if (!text) return true;
  if (!/^\+?[\d\s\-()]+$/.test(text)) return false;
  const digits = text.replace(/\D/g, '').length;
  return digits >= 7 && digits <= 15;
}

/** A whole number of days from 1 to 365, typed as plain digits. */
export function isValidDays(value: string): boolean {
  const text = value.trim();
  return /^\d{1,3}$/.test(text) && Number(text) >= 1 && Number(text) <= 365;
}

export const AMOUNT_ZERO_MESSAGE = 'Enter an amount greater than 0.';
export const AMOUNT_DECIMALS_MESSAGE = 'Amount can have at most 2 decimal places.';

/** The balance message, in US dollars, with the real figure. */
export const amountOverBalanceMessage = (balanceFormatted: string): string =>
  `Amount can't be more than the balance due of ${balanceFormatted}.`;

/** What is wrong with a typed payment amount, or null. The balance is checked separately. */
export function receiptAmountError(value: string): string | null {
  const text = value.trim();
  if (!/^\d+\.?\d*$|^\.\d+$/.test(text)) return AMOUNT_ZERO_MESSAGE;
  const decimals = text.includes('.') ? text.split('.')[1]!.length : 0;
  if (decimals > 2) return AMOUNT_DECIMALS_MESSAGE;
  if (/^0*\.?0*$/.test(text)) return AMOUNT_ZERO_MESSAGE;
  return null;
}
