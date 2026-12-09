import { describe, expect, it } from 'vitest';
import { NEXT_CLOSE_SHIFT, TRANSITION_SUCCESS, submitSuccessMessage } from './transition-messages';

describe('submit success message', () => {
  it('says to close the shift next while the shift is still open', () => {
    for (const state of ['OPEN', 'METER_CLOSED']) {
      const text = submitSuccessMessage(state);
      expect(text.endsWith(NEXT_CLOSE_SHIFT)).toBe(true);
      expect(text).toContain('Submitted for review.');
    }
    expect(NEXT_CLOSE_SHIFT).toBe('Next: close the shift, then approve.');
  });

  it('adds nothing once the shift is closed', () => {
    expect(submitSuccessMessage('COMPLETED')).toBe(
      TRANSITION_SUCCESS.SubmitProductionReconciliation,
    );
    expect(submitSuccessMessage(undefined)).toBe(TRANSITION_SUCCESS.SubmitProductionReconciliation);
  });
});
