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
  /** An optional second signer, who must be someone other than the first. */
  signatory2Id?: string | null | undefined;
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
  if (choice.signatory2Id) {
    if (choice.signMode !== 'STORED' || !choice.signatoryId) {
      throw new AppError('VALIDATION_FAILED', 'Choose the first signer before adding a second');
    }
    if (choice.signatory2Id === choice.signatoryId) {
      throw new AppError('VALIDATION_FAILED', 'The two signers must be different people');
    }
  }
}

export type SignerSlot = {
  slot: 1 | 2;
  name: string;
  /** The login this signer uses, when the owner linked one. */
  membershipId: string | null;
  /** Who approved this signature on this draft (always the signer, in their own login). */
  approvedBy: string | null;
};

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
