import { describe, expect, it } from 'vitest';

import { reconciliationDayChoices } from './reconciliation-days';

describe('the days the Reconciliations page can show', () => {
  const recent = [
    { id: 'd7', date: '2026-12-07' },
    { id: 'd6', date: '2026-12-06' },
  ];

  it('lists days strictly by date, newest first, even a waiting day older than the recent ones', () => {
    const choices = reconciliationDayChoices({
      businessDays: recent,
      waitingDays: [{ id: 'jan15', date: '2026-01-15', waiting: 1 }],
      selected: recent[0],
    });
    expect(choices.map((c) => c.value)).toEqual(['d7', 'd6', 'jan15']);
    expect(choices[2]!.label).toBe('15 Jan 2026 · 1 waiting for review');
    expect(choices[0]!.label).toBe('7 Dec 2026');
  });

  it('lists a day once, with its waiting note', () => {
    const choices = reconciliationDayChoices({
      businessDays: recent,
      waitingDays: [{ id: 'd6', date: '2026-12-06', waiting: 2 }],
      selected: recent[0],
    });
    expect(choices.map((c) => c.value)).toEqual(['d7', 'd6']);
    expect(choices[1]!.label).toBe('6 Dec 2026 · 2 waiting for review');
  });

  it('always includes the day on screen', () => {
    const choices = reconciliationDayChoices({
      businessDays: recent,
      waitingDays: [],
      selected: { id: 'old', date: '2026-01-02' },
    });
    expect(choices.map((c) => c.value)).toEqual(['d7', 'd6', 'old']);
  });
});
