/**
 * Two suppliers in one business cannot share a name or a code. Names and codes are compared after
 * trimming, collapsing repeated spaces and ignoring case. Pure, so the wizard and the server give
 * the same answer.
 */

export type ExistingSupplier = { supplierId: string; name: string; code: string };

/** "  PUMA   Energy " becomes "puma energy". */
export function plainSupplierText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

export const DUPLICATE_SUPPLIER_NAME_MESSAGE = 'A supplier with this name already exists.';

export function duplicateSupplierCodeMessage(existingName: string): string {
  return `This supplier code is already used by ${existingName}.`;
}

/** The supplier already holding this name, if any. `ignoreSupplierId` is the one being edited. */
export function findDuplicateSupplierName(
  name: string,
  existing: readonly ExistingSupplier[],
  ignoreSupplierId?: string,
): ExistingSupplier | undefined {
  const wanted = plainSupplierText(name);
  if (!wanted) return undefined;
  return existing.find(
    (other) => other.supplierId !== ignoreSupplierId && plainSupplierText(other.name) === wanted,
  );
}

/** The supplier already using this code, if any. */
export function findDuplicateSupplierCode(
  code: string,
  existing: readonly ExistingSupplier[],
  ignoreSupplierId?: string,
): ExistingSupplier | undefined {
  const wanted = plainSupplierText(code);
  if (!wanted) return undefined;
  return existing.find(
    (other) => other.supplierId !== ignoreSupplierId && plainSupplierText(other.code) === wanted,
  );
}
