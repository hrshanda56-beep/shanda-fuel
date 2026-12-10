import { describe, expect, it } from 'vitest';

import { reconciliationDayChoices } from './reconciliation-days';

describe('the days the Reconciliations page can show', () => {
  const recent = [
    { id: 'd7', date: '2026-12-07' },
    { id: 'd6', date: '2026-12-06' },
  ];

  it('lists days waiting for review first, even when they are older than the recent days', () => {
    const choices = reconciliationDayChoices({
      businessDays: recent,
      waitingDays: [{ id: 'jan15', date: '2026-01-15', waiting: 1 }],
      selected: recent[0],
    });
    expect(choices.map((c) => c.value)).toEqual(['jan15', 'd7', 'd6']);
    expect(choices[0]!.label).toBe('15 Jan 2026 · 1 waiting for review');
    expect(choices[1]!.label).toBe('07 Dec 2026');
  });

  it('lists a day once, with its waiting note', () => {
    const choices = reconciliationDayChoices({
      businessDays: recent,
      waitingDays: [{ id: 'd6', date: '2026-12-06', waiting: 2 }],
      selected: recent[0],
    });
    expect(choices.map((c) => c.value)).toEqual(['d6', 'd7']);
    expect(choices[0]!.label).toBe('06 Dec 2026 · 2 waiting for review');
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
