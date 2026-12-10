import { formatBusinessDate } from '../../../design-system/formatters';

export type DayChoiceInput = {
  businessDays: ReadonlyArray<{ id: string; date: string }>;
  /** Days of any age that have a reconciliation waiting for review. */
  waitingDays: ReadonlyArray<{ id: string; date: string; waiting: number }>;
  selected: { id: string; date: string } | null | undefined;
};

export type DayChoice = { value: string; label: string };

/**
 * The days the Reconciliations page can show: first the days with something waiting for review,
 * newest first, then the recent days. A day is listed once, and the day on screen is always there.
 */
export function reconciliationDayChoices(input: DayChoiceInput): DayChoice[] {
  const choices: DayChoice[] = [];
  const seen = new Set<string>();
  const add = (id: string, date: string, note?: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    choices.push({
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
  return choices;
}
