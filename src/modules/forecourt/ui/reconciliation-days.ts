import { formatBusinessDate } from '../../../design-system/formatters';

export type DayChoiceInput = {
  businessDays: ReadonlyArray<{ id: string; date: string }>;
  /** Days of any age that have a reconciliation waiting for review. */
  waitingDays: ReadonlyArray<{ id: string; date: string; waiting: number }>;
  selected: { id: string; date: string } | null | undefined;
};

export type DayChoice = { value: string; label: string };

/**
 * The days the Reconciliations page can show, newest first, with a note on days waiting for review. A day is listed once, and the day on screen is always there.
 */
export function reconciliationDayChoices(input: DayChoiceInput): DayChoice[] {
  const choices: Array<DayChoice & { date: string }> = [];
  const seen = new Set<string>();
  const add = (id: string, date: string, note?: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    choices.push({
      date,
      value: id,
      label: note ? `${formatBusinessDate(date)} · ${note}` : formatBusinessDate(date),
    });
  };
  for (const day of input.waitingDays) {
    add(
      day.id,
      day.date,
      day.waiting === 1 ? '1 waiting for review' : `${day.waiting} waiting for review`,
    );
  }
  for (const day of input.businessDays) add(day.id, day.date);
  if (input.selected) add(input.selected.id, input.selected.date);
  // Strictly by date, newest first; a day with something waiting keeps its note but not a place of its own.
  return choices
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .map(({ value, label }) => ({ value, label }));
}
