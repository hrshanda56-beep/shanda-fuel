import { formatBusinessDate, formatDateTime } from './formatters';

/**
 * Under a date field: the date said back in the app's own words, so a wrong day or hour is easy to
 * spot. `kind="date"` reads a date-only value ("2026-12-09"); `kind="datetime"` reads a
 * `datetime-local` value in the viewer's own clock ("That is 9 Dec 2026, 18:03.").
 */
export function DateReadBack({
  value,
  kind = 'datetime',
}: {
  value: string;
  kind?: 'date' | 'datetime';
}) {
  if (!value) return null;
  let text: string;
  if (kind === 'date') {
    text = formatBusinessDate(value);
  } else {
    const at = new Date(value);
    if (Number.isNaN(at.getTime())) return null;
    text = formatDateTime(at);
  }
  if (text === '—') return null;
  return (
    <p className="field-readback" aria-live="polite">
      That is {text}.
    </p>
  );
}
