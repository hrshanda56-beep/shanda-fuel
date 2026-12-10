import { describe, expect, it } from 'vitest';
import type { SupplierTransaction } from './application';
import { checkSupplierName } from './new-supplier-checks';
import { assertSupplierNameAndCodeFree } from './persistence';
import {
  DUPLICATE_SUPPLIER_NAME_MESSAGE,
  duplicateSupplierCodeMessage,
  findDuplicateSupplierCode,
  findDuplicateSupplierName,
  plainSupplierText,
} from './supplier-duplicates';

const puma = { supplierId: 's1', name: 'Puma Energy Zimbabwe', code: 'PUMA-001' };
const zuva = { supplierId: 's2', name: 'Zuva Petroleum', code: 'ZUVA' };
const existing = [puma, zuva];

describe('supplier duplicates', () => {
  it('compares after trimming, collapsing spaces and ignoring case', () => {
    expect(plainSupplierText('  PUMA   Energy  zimbabwe ')).toBe('puma energy zimbabwe');
  });
  it('finds an exact name, a different case and extra spaces', () => {
    expect(findDuplicateSupplierName('Puma Energy Zimbabwe', existing)).toBe(puma);
    expect(findDuplicateSupplierName('puma energy zimbabwe', existing)).toBe(puma);
    expect(findDuplicateSupplierName(' PUMA   ENERGY  zimbabwe ', existing)).toBe(puma);
    expect(findDuplicateSupplierName('Puma Energy', existing)).toBeUndefined();
    expect(findDuplicateSupplierName('', existing)).toBeUndefined();
  });
  it('finds the same code in a different case', () => {
    expect(findDuplicateSupplierCode('puma-001', existing)).toBe(puma);
    expect(findDuplicateSupplierCode('PUMA-001', existing)).toBe(puma);
    expect(findDuplicateSupplierCode(' Puma-001 ', existing)).toBe(puma);
    expect(findDuplicateSupplierCode('PUMA-002', existing)).toBeUndefined();
  });
  it('lets a supplier keep its own name and code when it is the one being edited', () => {
    expect(findDuplicateSupplierName('Puma Energy Zimbabwe', existing, 's1')).toBeUndefined();
    expect(findDuplicateSupplierCode('puma-001', existing, 's1')).toBeUndefined();
    expect(findDuplicateSupplierName('Puma Energy Zimbabwe', existing, 's2')).toBe(puma);
  });
  it('says so under the name and under the code', () => {
    const found = checkSupplierName('NEW', 'puma energy zimbabwe', existing);
    expect(found['supplier-legal-name']).toBe(DUPLICATE_SUPPLIER_NAME_MESSAGE);
    expect(DUPLICATE_SUPPLIER_NAME_MESSAGE).toBe('A supplier with this name already exists.');
    const code = checkSupplierName('puma-001', 'Brand New Co', existing);
    expect(code['supplier-code']).toBe(
      'This supplier code is already used by Puma Energy Zimbabwe.',
    );
    expect(checkSupplierName('NEW', 'Brand New Co', existing)).toEqual({});
  });
});

/** A transaction that answers the duplicate query with whatever rows the test gives it. */
function fakeTransaction(rows: { id: string; code: string; legal_name: string }[]) {
  return { execute: async () => rows } as unknown as SupplierTransaction;
}
const context = { tenantId: 't1' } as never;
const row = { id: 's1', code: 'PUMA-001', legal_name: 'Puma Energy Zimbabwe' };

describe('the server refuses a duplicate supplier', () => {
  it('refuses the same name in another case or with extra spaces', async () => {
    for (const name of [
      'Puma Energy Zimbabwe',
      'puma energy zimbabwe',
      ' PUMA   ENERGY  zimbabwe',
    ]) {
      await expect(
        assertSupplierNameAndCodeFree(fakeTransaction([row]), context, name, 'NEW'),
      ).rejects.toThrow(DUPLICATE_SUPPLIER_NAME_MESSAGE);
    }
  });
  it('refuses the same code in another case and names the supplier that has it', async () => {
    await expect(
      assertSupplierNameAndCodeFree(fakeTransaction([row]), context, 'Brand New Co', 'puma-001'),
    ).rejects.toThrow(duplicateSupplierCodeMessage('Puma Energy Zimbabwe'));
  });
  it('allows a supplier to keep its own name and code', async () => {
    await expect(
      assertSupplierNameAndCodeFree(
        fakeTransaction([row]),
        context,
        'Puma Energy Zimbabwe',
        'puma-001',
        's1',
      ),
    ).resolves.toBeUndefined();
  });
  it('allows a new name and code', async () => {
    await expect(
      assertSupplierNameAndCodeFree(fakeTransaction([]), context, 'Brand New Co', 'NEW'),
    ).resolves.toBeUndefined();
  });
});
