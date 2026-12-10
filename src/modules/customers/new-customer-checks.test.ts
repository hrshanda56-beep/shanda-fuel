import { describe, expect, it } from 'vitest';
import {
  checkCustomerName,
  checkCustomerPhone,
  checkCustomerTerms,
  findDuplicateCustomer,
  kindNeedsTerms,
} from './new-customer-checks';
import { createCustomerWithAccountSchema } from './validation';

describe('new customer checks', () => {
  it('needs a name, or the staff member’s name for staff', () => {
    expect(checkCustomerName('', '', '')).toHaveProperty('add-customer-name');
    expect(checkCustomerName('CREDIT', 'Acme', '')).toEqual({});
    expect(checkCustomerName('STAFF', '', '')).toHaveProperty('add-customer-staff');
    expect(checkCustomerName('STAFF', '', 'Tendai')).toEqual({});
  });

  it('needs a limit for credit and staff, and sensible days to pay', () => {
    expect(checkCustomerTerms('', '', '')).toEqual({});
    expect(checkCustomerTerms('PREPAID_VALUE', '', '')).toEqual({});
    expect(checkCustomerTerms('CREDIT', '', '')).toHaveProperty('add-customer-limit');
    expect(checkCustomerTerms('CREDIT', '0', '')).toHaveProperty('add-customer-limit');
    expect(checkCustomerTerms('CREDIT', '1000', '')).toEqual({});
    expect(checkCustomerTerms('CREDIT', '1000', 'x')).toHaveProperty('add-customer-days');
    expect(checkCustomerTerms('CREDIT', '1000', '400')).toHaveProperty('add-customer-days');
    expect(checkCustomerTerms('STAFF', '60.50', '')).toEqual({});
  });

  it('knows which kinds have terms', () => {
    expect(kindNeedsTerms('CREDIT')).toBe(true);
    expect(kindNeedsTerms('PREPAID_LITRES')).toBe(false);
  });

  it('checks the phone number with the shared rule', () => {
    expect(checkCustomerPhone('')).toEqual({});
    expect(checkCustomerPhone('+263 77 123 4567')).toEqual({});
    expect(checkCustomerPhone('abc')['add-customer-phone']).toBe(
      'Enter a valid phone number, for example +263 77 123 4567.',
    );
    expect(checkCustomerPhone('123456')).toHaveProperty('add-customer-phone');
  });

  it('states the credit limit range and bounds it at 1 to 1,000,000 with 2 decimals', () => {
    const range = 'Enter a number between 1 and 1,000,000, for example 1000.';
    expect(checkCustomerTerms('CREDIT', '1', '')).toEqual({});
    expect(checkCustomerTerms('CREDIT', '1000000', '')).toEqual({});
    expect(checkCustomerTerms('CREDIT', '1000000.01', '')['add-customer-limit']).toBe(range);
    expect(checkCustomerTerms('CREDIT', '0.5', '')['add-customer-limit']).toBe(range);
    expect(checkCustomerTerms('CREDIT', '99999999', '')['add-customer-limit']).toBe(range);
    expect(checkCustomerTerms('CREDIT', '0', '')['add-customer-limit']).toBe(range);
    expect(checkCustomerTerms('CREDIT', '-5', '')['add-customer-limit']).toBe(range);
  });

  it('says which of the three credit limit problems it is (empty, range, decimals)', () => {
    const empty = 'Enter the credit limit, for example 1000.';
    const decimals = 'Enter an amount with at most 2 decimals, for example 1000.00.';
    expect(checkCustomerTerms('CREDIT', '', '')['add-customer-limit']).toBe(empty);
    expect(checkCustomerTerms('CREDIT', 'abc', '')['add-customer-limit']).toBe(empty);
    expect(checkCustomerTerms('CREDIT', '1000.555', '')['add-customer-limit']).toBe(decimals);
    expect(checkCustomerTerms('CREDIT', '10.123', '')['add-customer-limit']).toBe(decimals);
    expect(checkCustomerTerms('CREDIT', '1000.55', '')).toEqual({});
  });

  it('states the days-to-pay range from the real limits', () => {
    const range = 'Enter a number between 0 and 365, for example 30.';
    expect(checkCustomerTerms('CREDIT', '1000', '0')).toEqual({});
    expect(checkCustomerTerms('CREDIT', '1000', '365')).toEqual({});
    expect(checkCustomerTerms('CREDIT', '1000', '366')['add-customer-days']).toBe(range);
    expect(checkCustomerTerms('CREDIT', '1000', 'x')['add-customer-days']).toBe(range);
  });

  it('blocks a duplicate name, ignoring case and repeated spaces, and links to the existing one', () => {
    const existing = [{ name: 'City Council Fleet', href: '/customers/abc' }];
    expect(findDuplicateCustomer('  city   council fleet ', existing)?.href).toBe('/customers/abc');
    expect(checkCustomerName('CREDIT', 'CITY COUNCIL FLEET', '', existing)).toEqual({
      'add-customer-name':
        'A customer called "City Council Fleet" already exists. Use a different name or open the existing account.',
    });
    expect(checkCustomerName('CREDIT', 'City Council', '', existing)).toEqual({});
  });
});

describe('server schema for a new customer', () => {
  const base = {
    commandType: 'CreateCustomerWithAccount' as const,
    tenantId: '7e100000-0000-4000-8000-000000001000',
    accountReference: 'ACME-1234',
    displayName: 'Acme',
    accountType: 'CREDIT' as const,
    currency: 'USD',
    creditLimit: '1000',
  };

  it('accepts a normal credit customer', () => {
    expect(createCustomerWithAccountSchema.safeParse(base).success).toBe(true);
  });

  it('rejects a bad phone number', () => {
    const result = createCustomerWithAccountSchema.safeParse({
      ...base,
      contactMetadata: { phone: 'abc' },
    });
    expect(result.success).toBe(false);
    expect(
      createCustomerWithAccountSchema.safeParse({
        ...base,
        contactMetadata: { phone: '+263 77 123 4567' },
      }).success,
    ).toBe(true);
  });

  it('rejects a credit limit above 1,000,000 or below 1, or with more than 2 decimals', () => {
    for (const creditLimit of ['1000000.01', '0.99', '5000000', '10.555']) {
      expect(createCustomerWithAccountSchema.safeParse({ ...base, creditLimit }).success).toBe(
        false,
      );
    }
    expect(
      createCustomerWithAccountSchema.safeParse({ ...base, creditLimit: '1000000' }).success,
    ).toBe(true);
  });

  it('rejects days to pay outside 0 to 365', () => {
    expect(createCustomerWithAccountSchema.safeParse({ ...base, creditDays: 366 }).success).toBe(
      false,
    );
    expect(createCustomerWithAccountSchema.safeParse({ ...base, creditDays: 365 }).success).toBe(
      true,
    );
  });
});
