import type { ReactNode } from 'react';

import { StatusBadge } from '../../../design-system/primitives';
import type { DayShiftRow } from './next-step';

/** `Day shift · 06:00 – 18:00` is shown as a name with its times underneath. */
function splitHeading(heading: string): { name: string; times: string | null } {
  const at = heading.indexOf(' · ');
  return at < 0
    ? { name: heading, times: null }
    : { name: heading.slice(0, at), times: heading.slice(at + 3) };
}

/** Capitalised for the badge: the words come from the shared status wording, which is lower-case in places. */
function badgeText(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * One shift of the day, drawn like the other list rows of Daily operations: the name and its times
 * on the left, a status badge, and the button on the right. Both "Shifts on this day" lists use it.
 */
export function DayShiftItem({
  row,
  here = false,
  action,
  note,
}: Readonly<{
  row: DayShiftRow;
  /** The shift whose screen is open: it shows "This shift" instead of a button. */
  here?: boolean;
  /** The button for a shift not yet started. */
  action?: ReactNode;
  note?: string | null;
}>) {
  const { name, times } = splitHeading(row.heading);
  return (
    <li className="operations-list-row day-shift-item">
      <span className="day-shift-item-text">
        <strong>{name}</strong>
        {times ? <small>{times}</small> : null}
      </span>
      <span className="day-shift-item-end">
        <StatusBadge tone={here ? 'informational' : row.tone}>
          {here ? 'This shift' : badgeText(row.status)}
        </StatusBadge>
        {row.link && !here ? (
          <a className="button button-secondary button-sm" href={row.link.href}>
            {row.link.label}
          </a>
        ) : null}
        {action}
      </span>
      {note ? <small className="day-shift-item-note panel-detail">{note}</small> : null}
    </li>
  );
}
