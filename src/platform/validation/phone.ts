/**
 * The one phone-number rule for every phone field. Optional: empty is fine. Anything typed may
 * only use digits, spaces and + - ( ), and must hold 7 to 15 digits. Shared by screens and the
 * server so the same text passes or fails in both places.
 */

export const PHONE_MESSAGE = 'Enter a valid phone number, for example +263 77 123 4567.';

const ALLOWED = /^[\d\s+\-()]+$/;

export function isValidPhone(value: string | null | undefined): boolean {
  const text = (value ?? '').trim();
  if (!text) return true;
  if (!ALLOWED.test(text)) return false;
  const digits = text.replace(/\D/g, '').length;
  return digits >= 7 && digits <= 15;
}

/** The error to show for a typed phone number, or undefined when it is fine or empty. */
export function phoneError(value: string | null | undefined): string | undefined {
  return isValidPhone(value) ? undefined : PHONE_MESSAGE;
}
