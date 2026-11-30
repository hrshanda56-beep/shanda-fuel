import { ExactDecimal } from '../../platform/domain/primitives';
import { AppError } from '../../platform/errors';

const QUANTITY_SCALE = 3;

/** Litres (or kilograms) added up exactly, three decimals always. Nothing goes through a float. */
export function totalQuantity(quantities: readonly string[]): string {
  const total = quantities.reduce(
    (sum, value) => sum.add(new ExactDecimal(value)),
    new ExactDecimal('0'),
  );
  return total.value.toFixed(QUANTITY_SCALE);
}

/** Example: RN-2026-0007. The sequence restarts each calendar year, per company. */
export function formatReleaseNoteNumber(prefix: string, year: number, sequence: number): string {
  if (!/^[A-Za-z0-9-]{1,10}$/.test(prefix)) throw new Error('Invalid note prefix');
  if (!Number.isInteger(year) || year < 2000 || year > 2200) throw new Error('Invalid year');
  if (!Number.isInteger(sequence) || sequence < 1) throw new Error('Invalid sequence');
  return `${prefix}-${year}-${String(sequence).padStart(4, '0')}`;
}

/** "ABC 1234" and "abc1234" are the same truck. Mirrors the database's unique index. */
export function truckKey(registration: string): string {
  return registration.replace(/ /g, '').toUpperCase();
}

export type SignatureChoice = {
  signMode: 'HAND' | 'STORED';
  signatoryId: string | null | undefined;
  applyStamp: boolean;
};

/** Whether issuing needs the permission to apply the stored stamp or signature. */
export function needsSignAuthority(choice: SignatureChoice): boolean {
  return choice.signMode === 'STORED' || choice.applyStamp;
}

/** The choices that cannot work together, said in plain words. */
export function assertSignatureChoice(choice: SignatureChoice): void {
  if (choice.signMode === 'STORED' && !choice.signatoryId) {
    throw new AppError('VALIDATION_FAILED', 'Choose who signs, or choose to sign by hand');
  }
  if (choice.signMode === 'HAND' && choice.signatoryId) {
    throw new AppError(
      'VALIDATION_FAILED',
      'A person is only chosen when a stored signature is used',
    );
  }
}
