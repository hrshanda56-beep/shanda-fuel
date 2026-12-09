/** The limits on what can be typed when adding a customer. One place, read by screens and the server. */

export const CREDIT_LIMIT_MIN = 1;
export const CREDIT_LIMIT_MAX = 1_000_000;
export const CREDIT_LIMIT_DECIMALS = 2;
export const CREDIT_DAYS_MIN = 0;
export const CREDIT_DAYS_MAX = 365;

/** Collapses repeated spaces and ignores case, so "City  Council" and "city council" match. */
export function plainCustomerName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function duplicateCustomerMessage(existingName: string): string {
  return `A customer called "${existingName}" already exists. Use a different name or open the existing account.`;
}
