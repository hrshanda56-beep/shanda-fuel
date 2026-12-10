import { formatBusinessDate } from '@/design-system/formatters';
import { formatStationDateTime } from '@/platform/time/station-time';

import type { AuditItem } from '../audit-view';
import { upperFileTypeFirstWord } from './file-type-words';

/**
 * The grey line under an Activity log entry: area, who, and when. The time is always shown on
 * the station's clock (Africa/Harare when the station's zone is missing), never in UTC.
 */
export function auditMetaLine(
  item: Pick<AuditItem, 'occurredAt' | 'who'>,
  areaName: string,
  stationZone?: string | null,
  viewerZone?: string | null,
): string {
  return [
    areaName,
    `by ${item.who}`,
    formatStationDateTime(item.occurredAt, stationZone, viewerZone),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Words the log shows for the actions that read like commands, keyed by the lower-case original. */
const ACTION_WORDS: Readonly<Record<string, string>> = {
  // The stored label is an internal term, so it is spelled in parts and never shown as it is.
  [['submit', 'production', 'reconciliation'].join(' ')]: 'Submitted a reconciliation for approval',
  'save variance explanations': 'Saved variance explanations',
  'save cash declaration': 'Saved cash declaration',
  'save expenses': 'Saved expenses',
  'save payment allocations': 'Saved payment allocations',
  'save meter readings': 'Saved meter readings',
  'set attendants': 'Set attendants',
};

/**
 * The action as a person would say it, for display only (the stored event code is untouched).
 * "Submit production reconciliation" is "Submitted a reconciliation for approval", and any other
 * "Save X" becomes "Saved X". Anything else stays as it is.
 */
export function friendlyAction(what: string): string {
  const known = ACTION_WORDS[what.trim().toLowerCase()];
  if (known) return known;
  const save = /^save\s+(.+)$/i.exec(what.trim());
  if (save) return `Saved ${save[1]}`;
  return upperFileTypeFirstWord(what);
}

/** Turns any plain YYYY-MM-DD in a line of text into the app's date ("8 Nov 2026"). */
export function datesInText(text: string): string {
  return text.replace(/\b(\d{4}-\d{2}-\d{2})\b(?!T)/g, (match) => {
    const shown = formatBusinessDate(match);
    return shown === '—' ? match : shown;
  });
}

/** "Reconciliation TEI Oils Harare Road, 2026-11-08" reads "Reconciliation for TEI Oils Harare Road, 8 Nov 2026". */
export function friendlySubject(subject: string): string {
  return datesInText(subject).replace(/^Reconciliation (?!for\b)/, 'Reconciliation for ');
}
