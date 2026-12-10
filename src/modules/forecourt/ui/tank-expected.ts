import { formatQuantity } from '@/design-system/formatters';

/**
 * What to tell the person when the books cannot give a sensible "expected" for a tank: nothing
 * could be worked out (no opening stock recorded), or fuel sold is more than was ever put in.
 * Returns null when the expected figure can be trusted.
 */
export function expectedStockProblem(
  expectedLitres: string | null | undefined,
  unit?: 'LITRES' | 'KILOGRAMS',
  /** The fuel has more than one tank: the books are kept for the fuel, so no one tank has a figure. */
  sharedFuel = false,
): string | null {
  const text = (expectedLitres ?? '').trim();
  if (text === '') {
    if (sharedFuel) return null;
    return 'No opening stock is recorded for this tank, so the expected stock cannot be worked out. Record the opening stock first. Until then, the difference means nothing.';
  }
  if (text.startsWith('-') && Number(text) < 0) {
    return `The books say this tank is ${formatQuantity(text.replace(/^-/, ''), unit)} below empty. That usually means its opening stock was not recorded or is too low. Check the opening stock first. Until then, the difference means nothing.`;
  }
  return null;
}

/** The same warning as one short line, for the one-question-per-screen dip step. */
export function expectedStockNote(
  expectedLitres: string | null | undefined,
  sharedFuel = false,
): string | null {
  const text = (expectedLitres ?? '').trim();
  if (text === '') return sharedFuel ? null : 'No opening stock is recorded for this tank.';
  if (text.startsWith('-') && Number(text) < 0) {
    return 'The books show this tank below empty. Check its opening stock.';
  }
  return null;
}
