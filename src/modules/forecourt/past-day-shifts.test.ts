import { describe, expect, it } from 'vitest';

import {
  dateChoice,
  dayCoverage,
  partialDayLine,
  recordedDayLine,
  shiftChoices,
} from './past-day-shifts';

const templates = [
  { id: 'day', name: 'Day shift' },
  { id: 'night', name: 'Night shift' },
];

describe('which shifts are recorded on a past day', () => {
  it('is none when no shift is recorded', () => {
    expect(dayCoverage(templates, []).state).toBe('none');
  });

  it('is partial when some, but not all, of the shifts are recorded', () => {
    const coverage = dayCoverage(templates, [{ templateId: 'day', state: 'COMPLETED' }]);
    expect(coverage.state).toBe('partial');
    expect(partialDayLine(coverage)).toBe('Day shift recorded · Night shift not yet');
    expect(recordedDayLine(coverage)).toBe('Day shift, Night shift not started');
  });

  it('is complete when every shift is recorded', () => {
    const coverage = dayCoverage(templates, [
      { templateId: 'night', state: 'OPEN' },
      { templateId: 'day', state: 'COMPLETED' },
    ]);
    expect(coverage.state).toBe('complete');
    expect(recordedDayLine(coverage)).toBe('Day shift, Night shift');
  });

  it('keeps the station order, whatever order the shifts were recorded in', () => {
    const coverage = dayCoverage(templates, [{ templateId: 'night', state: 'OPEN' }]);
    expect(partialDayLine(coverage)).toBe('Day shift not yet · Night shift recorded');
  });

  it('numbers a shift that has no name and ignores a shift with no schedule', () => {
    const coverage = dayCoverage(
      [{ id: 'a', name: ' ' }, templates[1]!],
      [{ templateId: null, state: 'OPEN' }],
    );
    expect(coverage.state).toBe('none');
    expect(coverage.items[0]?.name).toBe('Shift 1');
  });
});

describe('the date list and the shift picker', () => {
  const none = dayCoverage(templates, []);
  const partial = dayCoverage(templates, [{ templateId: 'day', state: 'COMPLETED' }]);
  const complete = dayCoverage(templates, [
    { templateId: 'day', state: 'COMPLETED' },
    { templateId: 'night', state: 'COMPLETED' },
  ]);

  it('leaves a date with no record as it was, and a partly recorded date open to pick', () => {
    expect(dateChoice(false, null)).toEqual({ disabled: false, detail: undefined });
    expect(dateChoice(true, partial)).toEqual({
      disabled: false,
      detail: 'Day shift recorded · Night shift not yet',
    });
  });

  it('does not offer to add a shift to a day that is locked', () => {
    expect(dateChoice(true, partial, true)).toEqual({
      disabled: true,
      detail: 'Day shift recorded · Night shift not yet · Day is locked',
    });
  });

  it('disables a date only when every shift is recorded', () => {
    expect(dateChoice(true, complete)).toEqual({ disabled: true, detail: 'All shifts recorded' });
  });

  it('keeps "Already added" for a day with no shifts, and for a station with one shift', () => {
    expect(dateChoice(true, none)).toEqual({ disabled: true, detail: 'Already added' });
    expect(dateChoice(true, null)).toEqual({ disabled: true, detail: 'Already added' });
  });

  it('lists every shift, with the recorded ones disabled', () => {
    expect(shiftChoices(partial)).toEqual([
      { id: 'day', name: 'Day shift', disabled: true, detail: 'Already recorded' },
      { id: 'night', name: 'Night shift', disabled: false, detail: undefined },
    ]);
    expect(shiftChoices(none).every((choice) => !choice.disabled)).toBe(true);
  });
});
