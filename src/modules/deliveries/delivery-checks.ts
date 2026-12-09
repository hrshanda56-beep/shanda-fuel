/**
 * The checks behind the "Record delivery" guide, one per question. Each returns errors keyed by
 * the id of the field to put the cursor on. Pure, so they are tested alone.
 */

import {
  FUTURE_DELIVERY_MESSAGE,
  dipOrderProblem,
  dipProblem,
  isFutureDelivery,
  quantityProblem,
  roomProblem,
  type TankLimits,
} from './delivery-limits';

export type Errors = Record<string, string>;

const AMOUNT = /^\d+(?:\.\d{1,3})?$/;

export function checkSupplier(supplierId: string): Errors {
  return supplierId ? {} : { 'rd-supplier': 'Choose the supplier who delivered the fuel.' };
}

export function checkTank(tankId: string): Errors {
  return tankId ? {} : { 'rd-tank': 'Choose the fuel and tank.' };
}

function checkAmount(id: string, value: string, what: string): Errors {
  const text = value.trim();
  if (!text) return { [id]: `Enter ${what}.` };
  if (!AMOUNT.test(text)) return { [id]: `Enter ${what} as a number, for example 5000 or 4980.5.` };
  return {};
}

/**
 * The delivery note: its number, when the fuel arrived, and the quantity written on it. The litres
 * must be above 0 and fit in the tank; the arrival cannot be in the future.
 */
export function checkNote(
  noteNumber: string,
  deliveredAt: string,
  noteQuantity: string,
  tank?: TankLimits,
  now: Date = new Date(),
): Errors {
  const errors: Errors = {};
  if (!noteNumber.trim()) errors['rd-note-number'] = 'Enter the delivery note number.';
  if (!deliveredAt || Number.isNaN(new Date(deliveredAt).getTime())) {
    errors['rd-delivered-at'] = 'Enter when the fuel arrived.';
  } else if (isFutureDelivery(deliveredAt, now)) {
    errors['rd-delivered-at'] = FUTURE_DELIVERY_MESSAGE;
  }
  if (!noteQuantity.trim()) {
    errors['rd-note-litres'] = 'Enter the quantity on the note.';
  } else {
    const problem = quantityProblem(noteQuantity, tank);
    if (problem) errors['rd-note-litres'] = problem;
  }
  return errors;
}

/** What was received: above 0, within the tank, and within the room the books say is left. */
export function checkReceived(receivedQuantity: string, tank?: TankLimits): Errors {
  if (!receivedQuantity.trim()) {
    return { 'rd-received-litres': 'Enter the quantity you received.' };
  }
  const problem = quantityProblem(receivedQuantity, tank) ?? roomProblem(receivedQuantity, tank);
  return problem ? { 'rd-received-litres': problem } : {};
}

/**
 * Dips are optional, but when one is given it is 0 or more and at most the tank's capacity, and the
 * dip after is not lower than the dip before.
 */
export function checkDips(before: string, after: string, tank?: TankLimits): Errors {
  const errors: Errors = {};
  if (before.trim()) {
    const problem = dipProblem(before, tank);
    if (problem) errors['rd-dip-before'] = problem;
  }
  if (after.trim()) {
    const problem = dipProblem(after, tank);
    if (problem) errors['rd-dip-after'] = problem;
  }
  if (!errors['rd-dip-before'] && !errors['rd-dip-after'] && before.trim() && after.trim()) {
    const order = dipOrderProblem(before, after);
    if (order) errors['rd-dip-after'] = order;
  }
  return errors;
}

/** A water reading is optional, but when a result is chosen a reading must be a number. */
export function checkWater(result: string, readingMm: string): Errors {
  if (!result || !readingMm.trim()) return {};
  return checkAmount('rd-water-mm', readingMm, 'the water found in millimetres');
}
