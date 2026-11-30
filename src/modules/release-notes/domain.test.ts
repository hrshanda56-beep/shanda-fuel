import { describe, expect, it } from 'vitest';
import {
  assertSignatureChoice,
  formatReleaseNoteNumber,
  needsSignAuthority,
  totalQuantity,
  truckKey,
} from './domain';
import {
  saveReleaseNoteDraftSchema,
  setReleaseNoteStampSchema,
  RELEASE_NOTE_COMMAND_POLICY,
  RELEASE_NOTE_COMMAND_SCHEMAS,
} from './contracts';

const ids = {
  tenant: '11111111-1111-4111-8111-111111111111',
  entity: '22222222-2222-4222-8222-222222222222',
};
const draft = {
  commandType: 'SaveReleaseNoteDraft' as const,
  tenantId: ids.tenant,
  legalEntityId: ids.entity,
  buyerName: 'Triumph Energy',
  depotName: 'Feruka',
  issueDate: '2026-11-30',
  truckReg: 'AEJ 1234',
  driverName: 'T. Moyo',
  lines: [{ description: 'ULP', sOrdNumber: 'S-ORD 1', quantity: '30000' }],
};

describe('release note arithmetic', () => {
  it('adds quantities exactly, with three decimals', () => {
    expect(totalQuantity(['30000', '15000.5', '0.125'])).toBe('45000.625');
    expect(totalQuantity(['0.1', '0.2'])).toBe('0.300');
  });

  it('numbers notes by year and sequence', () => {
    expect(formatReleaseNoteNumber('RN', 2026, 7)).toBe('RN-2026-0007');
    expect(() => formatReleaseNoteNumber('bad prefix', 2026, 1)).toThrow();
    expect(() => formatReleaseNoteNumber('RN', 2026, 0)).toThrow();
  });

  it('treats trucks written with different spacing or capitals as the same truck', () => {
    expect(truckKey('aej 1234')).toBe(truckKey('AEJ1234'));
    expect(truckKey('AEJ 1234')).not.toBe(truckKey('AEJ 1235'));
  });
});

describe('stamp and signature choices', () => {
  it('needs the sign authority for a stored signature or the stamp, not for a hand signature', () => {
    expect(needsSignAuthority({ signMode: 'HAND', signatoryId: null, applyStamp: false })).toBe(
      false,
    );
    expect(needsSignAuthority({ signMode: 'HAND', signatoryId: null, applyStamp: true })).toBe(
      true,
    );
    expect(needsSignAuthority({ signMode: 'STORED', signatoryId: 'x', applyStamp: false })).toBe(
      true,
    );
  });

  it('refuses a stored signature with nobody chosen, and a person chosen for a hand signature', () => {
    expect(() =>
      assertSignatureChoice({ signMode: 'STORED', signatoryId: null, applyStamp: false }),
    ).toThrow();
    expect(() =>
      assertSignatureChoice({ signMode: 'HAND', signatoryId: 'x', applyStamp: false }),
    ).toThrow();
    expect(() =>
      assertSignatureChoice({ signMode: 'HAND', signatoryId: null, applyStamp: true }),
    ).not.toThrow();
  });
});

describe('release note commands', () => {
  it('accepts a normal draft and defaults the unit to litres', () => {
    const parsed = saveReleaseNoteDraftSchema.parse(draft);
    expect(parsed.lines[0]!.unitLabel).toBe('Litres');
    expect(parsed.signMode).toBe('HAND');
    expect(parsed.applyStamp).toBe(false);
    expect(parsed.rememberTruck).toBe(true);
  });

  it('refuses a number as a quantity, zero, and a missing S-ORD number', () => {
    const lines = (line: Record<string, unknown>) => ({
      ...draft,
      lines: [{ ...draft.lines[0], ...line }],
    });
    expect(saveReleaseNoteDraftSchema.safeParse(lines({ quantity: 30000 })).success).toBe(false);
    expect(saveReleaseNoteDraftSchema.safeParse(lines({ quantity: '0' })).success).toBe(false);
    expect(saveReleaseNoteDraftSchema.safeParse(lines({ quantity: '1.2345' })).success).toBe(false);
    expect(saveReleaseNoteDraftSchema.safeParse(lines({ sOrdNumber: '  ' })).success).toBe(false);
  });

  it('needs at least one line and no more than the limit', () => {
    expect(saveReleaseNoteDraftSchema.safeParse({ ...draft, lines: [] }).success).toBe(false);
    expect(
      saveReleaseNoteDraftSchema.safeParse({ ...draft, lines: Array(13).fill(draft.lines[0]) })
        .success,
    ).toBe(false);
  });

  it('accepts only a JPEG as the stamp', () => {
    const base = {
      commandType: 'SetReleaseNoteStamp',
      tenantId: ids.tenant,
      legalEntityId: ids.entity,
    };
    expect(
      setReleaseNoteStampSchema.safeParse({ ...base, stampJpegBase64: '/9j/4AAQSkZJRg==' }).success,
    ).toBe(true);
    expect(
      setReleaseNoteStampSchema.safeParse({ ...base, stampJpegBase64: 'iVBORw0KGgoAAAA=' }).success,
    ).toBe(false);
    expect(setReleaseNoteStampSchema.safeParse({ ...base, stampJpegBase64: null }).success).toBe(
      true,
    );
  });

  it('guards every command with a permission and an audit code', () => {
    for (const type of Object.keys(RELEASE_NOTE_COMMAND_SCHEMAS)) {
      const policy = RELEASE_NOTE_COMMAND_POLICY[type as keyof typeof RELEASE_NOTE_COMMAND_POLICY];
      expect(policy.permissionCode).toMatch(/^release_note\./);
      expect(policy.auditActionCode).toMatch(/^RELEASE_NOTE\./);
    }
    // Loading the stamp or a signature is the owner's alone.
    expect(RELEASE_NOTE_COMMAND_POLICY.SetReleaseNoteStamp.permissionCode).toBe(
      'release_note.authority.manage',
    );
    expect(RELEASE_NOTE_COMMAND_POLICY.SaveReleaseNoteSignatory.permissionCode).toBe(
      'release_note.authority.manage',
    );
  });
});
