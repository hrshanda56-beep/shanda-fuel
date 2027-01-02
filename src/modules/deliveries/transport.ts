/**
 * The price of carrying a load: the litres that arrived × a price per litre, less any shorts or
 * losses typed in by hand. Pure; used by the screens, the commands and the reports. Nothing here
 * posts to any account.
 */
import { z } from 'zod';
import { ExactDecimal } from '../../platform/domain/primitives';

export const RATE_MESSAGE = 'The price per litre must be a number more than zero, such as 0.05';

export const TRANSPORTER_MESSAGE = 'Say who the transporter is before entering a price';
export const OVER_LOADED_MESSAGE = 'More cannot be delivered than was loaded';
export const SHORTS_MESSAGE = 'Shorts must be an amount more than zero, such as 150';
export const SHORTS_NEED_PRICE_MESSAGE = 'Enter the price per litre before taking off shorts';
export const SHORTS_OVER_CHARGE_MESSAGE = 'Shorts cannot be more than the transport charge';

/** True when both are numbers and more arrived than left the depot. */
export function deliveredOverLoaded(delivered: string, loaded: string): boolean {
  const number = /^\d+(\.\d+)?$/;
  if (!number.test(delivered.trim()) || !number.test(loaded.trim())) return false;
  return new ExactDecimal(delivered.trim()).value.gt(new ExactDecimal(loaded.trim()).value);
}

/** What is wrong with a typed price, or null. Empty means no price, which is allowed. */
export function checkRate(value: string): string | null {
  const typed = value.trim();
  if (!typed) return null;
  // The column is numeric(14, 6).
  return /^\d{1,8}(\.\d{1,6})?$/.test(typed) && /[1-9]/.test(typed) ? null : RATE_MESSAGE;
}

export const rateSchema = z
  .string()
  .trim()
  .max(24)
  .refine((value) => value !== '' && checkRate(value) === null, RATE_MESSAGE);

/** Litres × price, to four decimals; null when there is no price or no litres. */
export function transportCharge(litres: string | null, rate: string | null): string | null {
  if (!litres?.trim() || !rate?.trim() || checkRate(rate)) return null;
  if (!/^\d+(\.\d+)?$/.test(litres.trim())) return null;
  return new ExactDecimal(litres.trim()).multiply(new ExactDecimal(rate.trim())).value.toFixed(4);
}

/** What is wrong with typed shorts, or null. Empty means none. */
export function checkShorts(value: string): string | null {
  const typed = value.trim();
  if (!typed) return null;
  // The column is numeric(14, 4).
  return /^\d{1,10}(\.\d{1,4})?$/.test(typed) && /[1-9]/.test(typed) ? null : SHORTS_MESSAGE;
}

export const shortsSchema = z
  .string()
  .trim()
  .max(24)
  .refine((value) => value !== '' && checkShorts(value) === null, SHORTS_MESSAGE);

/** What is wrong with the price and the shorts taken together, each under its own box. */
export function transportProblems(
  rate: string,
  shorts: string,
  received: string | null,
): { rate?: string; shorts?: string } {
  const rateProblem = checkRate(rate);
  if (rateProblem) return { rate: rateProblem };
  const shortsProblem = checkShorts(shorts);
  if (shortsProblem) return { shorts: shortsProblem };
  if (!shorts.trim()) return {};
  if (!rate.trim()) return { shorts: SHORTS_NEED_PRICE_MESSAGE };
  const charge = transportCharge(received, rate);
  return charge && new ExactDecimal(shorts.trim()).value.gt(new ExactDecimal(charge).value)
    ? { shorts: SHORTS_OVER_CHARGE_MESSAGE }
    : {};
}

/** The charge less the shorts, to four decimals; null while there is no charge. */
export function transportPayable(charge: string | null, shorts: string | null): string | null {
  if (!charge) return null;
  if (!shorts?.trim() || checkShorts(shorts)) return charge;
  return new ExactDecimal(charge).subtract(new ExactDecimal(shorts.trim())).value.toFixed(4);
}

/** "2000.0000" as "2,000.00", keeping any further decimals that are not zero. */
export function chargeText(charge: string): string {
  const [whole = '0', fraction = ''] = charge.split('.');
  const decimals = fraction.replace(/0+$/, '').padEnd(2, '0');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${decimals}`;
}
