import { describe, expect, it } from 'vitest';
import { checkRecipientChoice } from './recipient-checks';

describe('who is this document for', () => {
  it('asks for a choice when nothing is picked', () => {
    expect(checkRecipientChoice('', false, '')).toEqual({ 'sd-who': 'Pick one to continue.' });
  });
  it('accepts a customer from the list', () => {
    expect(checkRecipientChoice('c1', false, 'Acme')).toEqual({});
  });
  it('asks for a name when Other is picked without one', () => {
    expect(checkRecipientChoice('', true, '  ')).toEqual({ 'sd-who-other': 'Type their name.' });
    expect(checkRecipientChoice('', true, 'Someone')).toEqual({});
  });
});
