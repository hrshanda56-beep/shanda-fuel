import { describe, expect, it } from 'vitest';

import { PHONE_MESSAGE, isValidPhone, phoneError } from './phone';

describe('phone rule', () => {
  it('accepts an empty value, because the field is optional', () => {
    expect(isValidPhone('')).toBe(true);
    expect(isValidPhone('   ')).toBe(true);
    expect(isValidPhone(undefined)).toBe(true);
  });

  it('accepts digits, spaces, + - ( ) with 7 to 15 digits', () => {
    expect(isValidPhone('+263 77 123 4567')).toBe(true);
    expect(isValidPhone('(0242) 123-456')).toBe(true);
    expect(isValidPhone('1234567')).toBe(true); // boundary: 7 digits
    expect(isValidPhone('123456789012345')).toBe(true); // boundary: 15 digits
  });

  it('rejects too few or too many digits', () => {
    expect(isValidPhone('123456')).toBe(false); // 6 digits
    expect(isValidPhone('1234567890123456')).toBe(false); // 16 digits
  });

  it('rejects letters and other characters', () => {
    expect(isValidPhone('abc')).toBe(false);
    expect(isValidPhone('0771234567x')).toBe(false);
    expect(isValidPhone('077.123.4567')).toBe(false);
    expect(isValidPhone('0771234567; drop')).toBe(false);
  });

  it('gives the agreed message', () => {
    expect(phoneError('abc')).toBe(PHONE_MESSAGE);
    expect(PHONE_MESSAGE).toBe('Enter a valid phone number, for example +263 77 123 4567.');
    expect(phoneError('+263 77 123 4567')).toBeUndefined();
  });
});
