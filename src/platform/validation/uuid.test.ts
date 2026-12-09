import { describe, expect, it } from 'vitest';

import { UNKNOWN_ID, isUuid, lookupId } from './uuid';

describe('ids in links', () => {
  it('knows a well-formed id', () => {
    expect(isUuid('44a2f799-f01d-4a73-b128-34cd011932c9')).toBe(true);
    expect(isUuid('44A2F799-F01D-4A73-B128-34CD011932C9')).toBe(true);
  });

  it('rejects anything else', () => {
    for (const value of [
      '',
      'abc',
      '123',
      '44a2f799-f01d-4a73-b128-34cd011932c',
      null,
      undefined,
    ]) {
      expect(isUuid(value)).toBe(false);
    }
  });

  it('looks up a bad id as an id that does not exist', () => {
    expect(lookupId('abc')).toBe(UNKNOWN_ID);
    expect(isUuid(UNKNOWN_ID)).toBe(true);
    expect(lookupId('44a2f799-f01d-4a73-b128-34cd011932c9')).toBe(
      '44a2f799-f01d-4a73-b128-34cd011932c9',
    );
  });
});
