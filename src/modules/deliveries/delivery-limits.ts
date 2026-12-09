/**
 * What a delivery may hold, given the tank it goes into. Pure, so the screen and the server give
 * the same answer with the same words. Litres are compared as exact decimals, never as floats.
 */
import Decimal from 'decimal.js';

/** A delivery may be stamped this far ahead of the clock (device and server clocks differ a little). */
export const FUTURE_GRACE_MINUTES = 5;

export type TankLimits = Readonly<{
  code: string;
  unit?: 'LITRES' | 'KILOGRAMS';
  /** What this one tank holds. */
  capacity: string;
  /** What the tank's cost pool holds, as the Inventory page shows it. Defaults to `capacity`. */
  poolCapacity?: string;
  /** What the books say is in the pool now. Null or absent when unknown. */
  books?: string | null;
}>;

export const FUTURE_DELIVERY_MESSAGE = 'The delivery date cannot be in the future.';
export const DIP_ORDER_MESSAGE = 'The dip after the delivery cannot be lower than the dip before.';

/** "9,000 L": grouped thousands, no needless decimals. */
export function quantityText(value: string, unit: 'LITRES' | 'KILOGRAMS' | undefined): string {
  const exact = new Decimal(value.trim());
  const [whole = '0', fraction = ''] = exact.toDecimalPlaces(3).toFixed().split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${grouped}${fraction ? `.${fraction}` : ''} ${unit === 'KILOGRAMS' ? 'kg' : 'L'}`;
}

export const capacityMessage = (tank: TankLimits) =>
  `A single delivery cannot be more than the tank capacity of ${quantityText(tank.capacity, tank.unit)}.`;

export const roomMessage = (tank: TankLimits, free: Decimal) =>
  `Tank ${tank.code} only has room for ${quantityText(free.toFixed(), tank.unit)}.`;

const AMOUNT = /^\d+(?:\.\d{1,3})?$/;

function rangeText(tank: TankLimits, what: 'positive' | 'dip') {
  const cap = quantityText(tank.capacity, tank.unit).replace(/ (L|kg)$/, '');
  const low = what === 'dip' ? '0' : 'more than 0';
  return what === 'dip'
    ? `Enter a number between ${low} and ${cap}, for example 5000.`
    : `Enter a number greater than 0 and no more than ${cap}, for example 5000.`;
}

/**
 * Null when `text` is a quantity above 0 that fits the tank; otherwise the message to show. With no
 * tank known, only the shape and "above 0" are checked.
 */
export function quantityProblem(text: string, tank: TankLimits | undefined): string | null {
  const value = text.trim();
  if (!AMOUNT.test(value) || new Decimal(value).lte(0)) {
    return tank
      ? rangeText(tank, 'positive')
      : 'Enter a number greater than 0, for example 5000 or 4980.5.';
  }
  if (tank && new Decimal(value).gt(tank.capacity)) return capacityMessage(tank);
  return null;
}

/** The room left in the tank's pool, or null when the books are not known. */
export function freeSpace(tank: TankLimits): Decimal | null {
  if (tank.books === null || tank.books === undefined) return null;
  const capacity = new Decimal(tank.poolCapacity ?? tank.capacity);
  const free = capacity.minus(tank.books);
  return free.isNegative() ? new Decimal(0) : free;
}

/** What was actually received must also fit in the room left. Null when it does or room is unknown. */
export function roomProblem(received: string, tank: TankLimits | undefined): string | null {
  if (!tank || !AMOUNT.test(received.trim())) return null;
  const free = freeSpace(tank);
  if (free === null) return null;
  return new Decimal(received.trim()).gt(free) ? roomMessage(tank, free) : null;
}

/** A dip is 0 or more and at most the tank's capacity. */
export function dipProblem(text: string, tank: TankLimits | undefined): string | null {
  const value = text.trim();
  if (!AMOUNT.test(value)) {
    return tank ? rangeText(tank, 'dip') : 'Enter the dip as a number, for example 5000.';
  }
  if (tank && new Decimal(value).gt(tank.capacity)) return rangeText(tank, 'dip');
  return null;
}

/** When both dips are known, the one after must not be lower than the one before. */
export function dipOrderProblem(before: string, after: string): string | null {
  const low = parseDecimal(before);
  const high = parseDecimal(after);
  if (!low || !high) return null;
  return high.lt(low) ? DIP_ORDER_MESSAGE : null;
}

function parseDecimal(text: string): Decimal | null {
  try {
    const value = new Decimal(text.trim());
    return value.isFinite() ? value : null;
  } catch {
    return null;
  }
}

/** True when the arrival time is later than `now` plus the grace. */
export function isFutureDelivery(deliveredAt: string | Date, now: Date = new Date()): boolean {
  const at = new Date(deliveredAt).getTime();
  if (Number.isNaN(at)) return false;
  return at > now.getTime() + FUTURE_GRACE_MINUTES * 60_000;
}
