/** The checks behind the release note guide. Pure, so they are tested alone. Keys are element ids. */

export type Errors = Record<string, string>;

const QUANTITY = /^\d+(\.\d{1,3})?$/;

export const checkBuyer = (buyerName: string): Errors =>
  buyerName.trim() ? {} : { 'rn-buyer': 'Say who the fuel is released to.' };

export const checkDepot = (depotName: string): Errors =>
  depotName.trim() ? {} : { 'rn-depot': 'Say which depot this goes to.' };

export function checkDates(issueDate: string, validUntil: string): Errors {
  const found: Errors = {};
  if (!issueDate) found['rn-date'] = 'Choose the date.';
  else if (validUntil && validUntil < issueDate)
    found['rn-valid'] = 'This is before the note date.';
  return found;
}

/** `savedReg` is the registration of a picked saved truck; otherwise the typed one is checked. */
export const checkTruck = (savedReg: string | null, typedReg: string): Errors =>
  (savedReg ?? typedReg).trim()
    ? {}
    : { 'rn-truck-reg': 'Choose a truck or type its registration.' };

export const checkDriver = (savedName: string | null, typedName: string): Errors =>
  (savedName ?? typedName).trim() ? {} : { 'rn-driver-name': 'Choose a driver or type the name.' };

export const checkProduct = (description: string): Errors =>
  description.trim() ? {} : { 'rn-product': 'Say which product.' };

export const checkSOrd = (sOrdNumber: string): Errors =>
  sOrdNumber.trim() ? {} : { 'rn-sord': 'Add the S-ORD number.' };

export const checkQuantity = (quantity: string): Errors =>
  QUANTITY.test(quantity.trim()) && Number(quantity) > 0
    ? {}
    : { 'rn-qty': 'Enter an amount above zero (up to 3 decimals).' };

export const checkSigner = (mode: 'HAND' | 'STORED', signatoryId: string): Errors =>
  mode === 'STORED' && !signatoryId ? { 'rn-signatory': 'Choose who signs.' } : {};

export type LineDraft = { description: string; sOrdNumber: string; quantity: string };

/** The first line step that still has a mistake, for the final check before saving. */
export function firstLineProblem(
  lines: readonly LineDraft[],
): { index: number; step: 'product' | 'sord' | 'qty' } | null {
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (Object.keys(checkProduct(line.description)).length) return { index, step: 'product' };
    if (Object.keys(checkSOrd(line.sOrdNumber)).length) return { index, step: 'sord' };
    if (Object.keys(checkQuantity(line.quantity)).length) return { index, step: 'qty' };
  }
  return null;
}
