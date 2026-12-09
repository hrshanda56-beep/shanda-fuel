import { lineGross } from './domain';

const DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/;

/** Returns the exact, ungrouped line amount for the money formatter. */
export function lineAmount(quantity: string, unitPrice: string): string {
  const cleanQuantity = quantity.trim();
  const cleanUnitPrice = unitPrice.trim();
  if (!DECIMAL_PATTERN.test(cleanQuantity) || !DECIMAL_PATTERN.test(cleanUnitPrice)) return '';

  try {
    return lineGross(cleanQuantity, cleanUnitPrice);
  } catch {
    return '';
  }
}
