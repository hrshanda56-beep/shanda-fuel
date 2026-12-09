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
  /** Optional further signers. They fill in order, and everyone must be a different person. */
  signatory2Id?: string | null | undefined;
  signatory3Id?: string | null | undefined;
  signatory4Id?: string | null | undefined;
  applyStamp: boolean;
};

/** Most signatures one note can carry. */
export const MAX_SIGNERS = 4;

/** The chosen signers in slot order, empty slots left out. */
export function signerIdsOf(choice: SignatureChoice): string[] {
  return [choice.signatoryId, choice.signatory2Id, choice.signatory3Id, choice.signatory4Id].filter(
    (id): id is string => Boolean(id),
  );
}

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
  const further = [choice.signatory2Id, choice.signatory3Id, choice.signatory4Id];
  if (further.some(Boolean)) {
    if (choice.signMode !== 'STORED' || !choice.signatoryId) {
      throw new AppError('VALIDATION_FAILED', 'Choose the first signer before adding another');
    }
    if (further.some((id, index) => id && index > 0 && !further[index - 1])) {
      throw new AppError('VALIDATION_FAILED', 'Add signers in order, without leaving a gap');
    }
    const ids = signerIdsOf(choice);
    if (new Set(ids).size !== ids.length) {
      throw new AppError('VALIDATION_FAILED', 'Each signer must be a different person');
    }
  }
}

export type SignerSlot = {
  slot: 1 | 2 | 3 | 4;
  name: string;
  /** The login this signer uses, when the owner linked one. */
  membershipId: string | null;
  /** Who approved this signature on this draft (always the signer, in their own login). */
  approvedBy: string | null;
};

/** Which fuels still have no S-ORD number, in plain words. Empty when every line has one. */
export function sOrdBlockers(
  lines: readonly { description: string; sOrdNumber: string }[],
): string[] {
  const missing = lines.filter((line) => line.sOrdNumber.trim() === '');
  if (missing.length === 0) return [];
  const names = missing.map((line) => line.description.trim() || 'a product');
  return [`The S-ORD number is missing for ${names.join(', ')}`];
}

/**
 * Why a note cannot be issued yet, in plain words (empty when it can). Each stored signature is
 * applied only when its signer approved it in their own login. The person issuing cannot apply
 * their own signature, with one exception: the owner needs no approval from anyone, so the owner
 * may apply their own, and any signature whose signer has no login linked to it.
 */
export function signatureBlockers(input: {
  slots: readonly SignerSlot[];
  actorMembershipId: string;
  issuerIsOwner: boolean;
}): string[] {
  const blockers: string[] = [];
  for (const signer of input.slots) {
    const own = signer.membershipId !== null && signer.membershipId === input.actorMembershipId;
    const approved = signer.membershipId !== null && signer.approvedBy === signer.membershipId;
    if (input.issuerIsOwner) {
      if (own || signer.membershipId === null || approved) continue;
      blockers.push(`${signer.name} must approve their signature first`);
    } else if (own) {
      blockers.push(
        `You cannot issue a note that carries your own signature; ask the owner or another person to issue it`,
      );
    } else if (signer.membershipId === null) {
      blockers.push(
        `${signer.name} has no login linked, so only the owner can apply their signature`,
      );
    } else if (!approved) {
      blockers.push(`${signer.name} must approve their signature first`);
    }
  }
  return blockers;
}
