/** What a person is told once a reconciliation moves on, so every screen that does it says the same. */
export const TRANSITION_SUCCESS: Record<string, string> = {
  SubmitProductionReconciliation:
    'Submitted for review. A manager can now check these figures. You cannot change them unless they are returned to you.',
  ReturnProductionReconciliation:
    'Returned for corrections. The supervisor can fix the figures and submit again.',
  ApproveProductionReconciliation: 'Approved and locked. The sales are now recorded.',
};

/**
 * The line added to the submit message while the shift is still open: a shift is closed on its own
 * step, and approving needs it closed. A day whose shift is already closed is told nothing extra.
 */
export const NEXT_CLOSE_SHIFT = 'Next: close the shift, then approve.';

export function submitSuccessMessage(shiftState: string | undefined): string {
  const base = TRANSITION_SUCCESS.SubmitProductionReconciliation!;
  return shiftState === 'OPEN' || shiftState === 'METER_CLOSED'
    ? `${base} ${NEXT_CLOSE_SHIFT}`
    : base;
}
