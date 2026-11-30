import type { StatusTone } from '@/design-system/primitives';
import type { ReleaseNoteStatus } from '../contracts';

/** One plain-language status per note, in the same words everywhere. */
export function noteStatusView(status: ReleaseNoteStatus): { text: string; tone: StatusTone } {
  if (status === 'VOIDED') return { text: 'Cancelled', tone: 'critical' };
  if (status === 'DRAFT') return { text: 'Draft', tone: 'pending' };
  return { text: 'Issued', tone: 'positive' };
}
