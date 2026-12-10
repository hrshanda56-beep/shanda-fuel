import { describe, expect, it } from 'vitest';

import { STALE_VERSION_MESSAGE } from '../forecourt/stale-version';
import { metersUnreadMessage } from '../forecourt/price-readings';
import { classifySaveFailure } from './save-problems';

const base = { what: 'Start using the price for Unleaded Petrol', savedBefore: false };

describe('what to do when saving stops', () => {
  it('sends the person to read the meters when that is what is missing', () => {
    expect(
      classifySaveFailure({
        ...base,
        status: 409,
        message: metersUnreadMessage('pump 2 (nozzle 1)'),
      }),
    ).toEqual({ kind: 'meters', pumps: 'pump 2 (nozzle 1)' });
  });

  it('says a change made on an out-of-date copy is dropped, naming it', () => {
    expect(classifySaveFailure({ ...base, status: 409, message: STALE_VERSION_MESSAGE })).toEqual({
      kind: 'stale',
      what: 'Start using the price for Unleaded Petrol',
    });
  });

  it('lets the person try again when nothing is wrong with the change itself', () => {
    expect(classifySaveFailure({ ...base, status: null }).kind).toBe('retry');
    expect(classifySaveFailure({ ...base, status: 500 }).kind).toBe('retry');
    expect(classifySaveFailure({ ...base, status: 429 }).kind).toBe('retry');
  });

  it('keeps the refusal text for a change the server refuses, and says what was saved', () => {
    const problem = classifySaveFailure({
      ...base,
      savedBefore: true,
      status: 403,
      message: 'requester cannot approve',
    });
    expect(problem.kind).toBe('other');
    expect('text' in problem && problem.text).toMatch(
      /Start using the price for Unleaded Petrol could not be saved\..*Everything before it was saved\./,
    );
  });

  it('does not take another conflict for a stale copy', () => {
    expect(
      classifySaveFailure({ ...base, status: 409, message: 'That already exists.' }).kind,
    ).toBe('other');
  });
});
