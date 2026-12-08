import { describe, expect, it } from 'vitest';
import {
  cleanShiftName,
  dayShiftStatus,
  dayShiftStatusLine,
  shiftHeading,
  shiftStatusWords,
  templateTimes,
  showsDayShiftStatus,
} from './shift-names';

const day = { id: 'd', name: 'Day shift' };
const night = { id: 'n', name: 'Night shift' };

describe('shift names', () => {
  it('puts the name before the times, and shows only the times when there is no name', () => {
    expect(shiftHeading('Night shift', '18:00 – 06:00')).toBe('Night shift · 18:00 – 06:00');
    expect(shiftHeading('  Night shift ', '18:00 – 06:00')).toBe('Night shift · 18:00 – 06:00');
    expect(shiftHeading(null, '18:00 – 06:00')).toBe('18:00 – 06:00');
    expect(shiftHeading('   ', '18:00 – 06:00')).toBe('18:00 – 06:00');
    expect(cleanShiftName(undefined)).toBeNull();
  });

  it('says in plain words where a shift stands, and never leaves a state unexplained', () => {
    expect(shiftStatusWords('COMPLETED')).toBe('closed');
    expect(shiftStatusWords('OPEN')).toBe('open');
    expect(shiftStatusWords('PLANNED')).toBe('not started yet');
    expect(shiftStatusWords('EXCEPTIONALLY_CLOSED')).toBe('closed as an exception');
    expect(shiftStatusWords('SOMETHING_NEW')).toBe('something new');
  });

  it('shows the shift that has run and the one still to come', () => {
    const items = dayShiftStatus(
      [day, night],
      [
        {
          id: 's1',
          state: 'COMPLETED',
          plannedStartAt: '2026-12-07T04:00:00Z',
          shiftTemplateId: 'd',
          shiftTemplateName: 'Day shift',
        },
      ],
    );
    expect(dayShiftStatusLine(items)).toBe('Day shift: closed · Night shift: not opened yet');
    expect(showsDayShiftStatus(items)).toBe(true);
  });

  it('lists opened shifts in the order they run, then the ones not opened yet', () => {
    const items = dayShiftStatus(
      [day, night, { id: 'x', name: 'Weekend shift' }],
      [
        {
          id: 's2',
          state: 'OPEN',
          plannedStartAt: '2026-12-07T16:00:00Z',
          shiftTemplateId: 'n',
          shiftTemplateName: 'Night shift',
        },
        {
          id: 's1',
          state: 'COMPLETED',
          plannedStartAt: '2026-12-07T04:00:00Z',
          shiftTemplateId: 'd',
          shiftTemplateName: 'Day shift',
        },
      ],
    );
    expect(dayShiftStatusLine(items)).toBe(
      'Day shift: closed · Night shift: open · Weekend shift: not opened yet',
    );
  });

  it('uses the name saved on the shift when its template has been taken out', () => {
    const items = dayShiftStatus(
      [night],
      [
        {
          id: 's1',
          state: 'COMPLETED',
          plannedStartAt: '2026-12-07T04:00:00Z',
          shiftTemplateId: 'gone',
          shiftTemplateName: 'Old morning shift',
        },
      ],
    );
    expect(dayShiftStatusLine(items)).toBe(
      'Old morning shift: closed · Night shift: not opened yet',
    );
  });

  it('numbers a shift that has no name instead of printing "null"', () => {
    const items = dayShiftStatus(
      [night],
      [{ id: 's1', state: 'OPEN', plannedStartAt: '2026-12-07T04:00:00Z' }],
    );
    expect(dayShiftStatusLine(items)).toBe('Shift 1: open · Night shift: not opened yet');
    expect(dayShiftStatusLine(items)).not.toContain('null');
  });

  it('is not shown for a station with a single shift', () => {
    expect(showsDayShiftStatus(dayShiftStatus([day], []))).toBe(false);
    expect(showsDayShiftStatus([])).toBe(false);
  });

  it('shows a shift that is not set up as its own line even if the station lists one shift', () => {
    const items = dayShiftStatus(
      [day],
      [
        {
          id: 's1',
          state: 'COMPLETED',
          plannedStartAt: '2026-12-07T04:00:00Z',
          shiftTemplateId: 'gone',
          shiftTemplateName: 'Late shift',
        },
      ],
    );
    expect(showsDayShiftStatus(items)).toBe(true);
    expect(dayShiftStatusLine(items)).toBe('Late shift: closed · Day shift: not opened yet');
  });
});

describe("a shift's times from its template", () => {
  it('works out the end, including a shift that ends the next day', () => {
    expect(templateTimes('06:00', 720)).toBe('06:00 – 18:00');
    expect(templateTimes('18:00:00', 720)).toBe('18:00 – 06:00');
    expect(templateTimes('22:30', 90)).toBe('22:30 – 00:00');
  });

  it('gives nothing rather than a wrong time when the start or length is missing', () => {
    expect(templateTimes(null, 720)).toBe('');
    expect(templateTimes('', 720)).toBe('');
    expect(templateTimes('06:00', 0)).toBe('');
    expect(templateTimes('later', 720)).toBe('');
  });
});
