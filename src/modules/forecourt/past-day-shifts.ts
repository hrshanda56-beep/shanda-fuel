/**
 * Which of a station's shifts are recorded on a day, for the "Record a past day" screens.
 * Pure functions: the screen passes in what it already holds.
 */
import { cleanShiftName } from './shift-names';

/** A shift the station runs (Settings, Station setup), in the order the station lists them. */
export type CoverageTemplate = { id: string; name: string };

/** A shift opened on a day. Shifts cancelled before they started are not passed in. */
export type CoverageShift = { templateId: string | null; state: string };

export type DayCoverage = {
  /** `none`: nothing recorded; `partial`: some of the shifts; `complete`: every shift. */
  state: 'none' | 'partial' | 'complete';
  items: { id: string; name: string; recorded: boolean }[];
};

export function dayCoverage(
  templates: readonly CoverageTemplate[],
  shifts: readonly CoverageShift[],
): DayCoverage {
  const items = templates.map((template, index) => ({
    id: template.id,
    name: cleanShiftName(template.name) ?? `Shift ${index + 1}`,
    recorded: shifts.some((shift) => shift.templateId === template.id),
  }));
  const recorded = items.filter((item) => item.recorded).length;
  const state =
    recorded === 0 ? 'none' : recorded === items.length ? 'complete' : ('partial' as const);
  return { state, items };
}

/** `Day shift recorded · Night shift not yet`, shown under a date that is only partly recorded. */
export function partialDayLine(coverage: DayCoverage): string {
  return coverage.items
    .map((item) => `${item.name} ${item.recorded ? 'recorded' : 'not yet'}`)
    .join(' · ');
}

/** `Day shift, Night shift not started`, shown beside a date in the list of recorded days. */
export function recordedDayLine(coverage: DayCoverage): string {
  return coverage.items
    .map((item) => (item.recorded ? item.name : `${item.name} not started`))
    .join(', ');
}

/** How one date in the past-day list looks: whether it can be picked, and the line under it. */
export function dateChoice(
  added: boolean,
  coverage: DayCoverage | null,
  /** The day is locked: nothing can be added to it any more. */
  locked = false,
): { disabled: boolean; detail: string | undefined } {
  if (!added) return { disabled: false, detail: undefined };
  if (coverage?.state === 'complete') return { disabled: true, detail: 'All shifts recorded' };
  if (locked && coverage?.state === 'partial') {
    return { disabled: true, detail: `${partialDayLine(coverage)} · Day is locked` };
  }
  if (coverage?.state === 'partial') return { disabled: false, detail: partialDayLine(coverage) };
  return { disabled: true, detail: 'Already added' };
}

/** Every shift of the station in the shift picker; the ones already on the day cannot be picked. */
export function shiftChoices(
  coverage: DayCoverage,
): { id: string; name: string; disabled: boolean; detail: string | undefined }[] {
  return coverage.items.map((item) => ({
    id: item.id,
    name: item.name,
    disabled: item.recorded,
    detail: item.recorded ? 'Already recorded' : undefined,
  }));
}
