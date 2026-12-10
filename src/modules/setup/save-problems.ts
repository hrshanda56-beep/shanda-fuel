import { isStaleVersion } from '../forecourt/stale-version';
import { readMetersUnread } from '../forecourt/price-readings';
import { friendlySetupError } from './guided-setup';

/**
 * What went wrong when the waiting changes were saved, and what the person can do about it. Every
 * kind has a way forward: read the meters, reload the latest, try again, or fix the one change.
 * Pure, so the dialog only draws what this decides.
 */
export type SaveProblem =
  /** A price cannot start before the pump meters are read. The way forward is a button to do it. */
  | { kind: 'meters'; pumps: string | null }
  /** Something moved on since the page was opened. The change was dropped; load the latest. */
  | { kind: 'stale'; what: string }
  /** Nothing is wrong with the change itself. Pressing save again can work. */
  | { kind: 'retry'; text: string }
  /** The change itself is refused. The text says why; the change can be removed or edited. */
  | { kind: 'other'; text: string };

export function classifySaveFailure(input: {
  /** `null` when the server could not be reached. */
  status: number | null;
  message?: string;
  /** What was being saved, in the words of the review list. */
  what: string;
  /** True when changes before this one were saved. */
  savedBefore: boolean;
}): SaveProblem {
  const { status, message, what, savedBefore } = input;
  if (status === null) {
    return {
      kind: 'retry',
      text: `No connection. ${savedBefore ? 'Everything before this point was saved. ' : ''}Nothing else was saved.`,
    };
  }
  if (status === 409) {
    const meters = readMetersUnread(message);
    if (meters) return { kind: 'meters', pumps: meters.pumps };
    if (isStaleVersion(message)) return { kind: 'stale', what };
  }
  const tail = savedBefore ? ' Everything before it was saved.' : '';
  const text = `${what} could not be saved. ${friendlySetupError(status, message)}${tail}`;
  return status === 429 || status >= 500 ? { kind: 'retry', text } : { kind: 'other', text };
}
