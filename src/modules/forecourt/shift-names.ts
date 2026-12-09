/**
 * Plain words for a station's shifts (for example Day and Night) on one business day.
 * Pure functions: the screens pass in what they already hold, so nothing here reads a clock or a
 * database.
 */

/** A shift as the day's list holds it. */
export type DayShift = {
  id: string;
  state: string;
  plannedStartAt: string | null;
  /** The shift's own name from its template, when it has one. */
  shiftTemplateName?: string | null;
  shiftTemplateId?: string | null;
};

/** A shift the station has set up (Settings, Station setup). */
export type StationShift = { id: string; name: string };

export type ShiftStatusItem = {
  /** The shift's id, or its template's id when it has not been opened on this day. */
  key: string;
  /** The name to show; null when the shift has no name, so the screen shows its times instead. */
  name: string | null;
  /** What has happened to it, in plain words. */
  status: string;
  /** Its planned start, used to keep the line in the order the shifts run. */
  startsAt: string | null;
};

/** Where a shift stands, in words a supervisor uses. */
export function shiftStatusWords(state: string): string {
  switch (state) {
    case 'PLANNED':
      return 'not started yet';
    case 'OPEN':
      return 'In progress';
    case 'METER_CLOSED':
      return 'meters closed, report to finish';
    case 'COMPLETED':
      return 'Closed';
    case 'EXCEPTIONALLY_CLOSED':
      return 'closed as an exception';
    case 'NOT_OPERATED':
      return 'not operated';
    case 'CANCELLED_BEFORE_START':
      return 'cancelled';
    default:
      return state.toLowerCase().replace(/_/g, ' ');
  }
}

/** What a shift that has not been started shows as its state. */
export const NOT_STARTED = 'Not started';

/** A name worth showing: trimmed, and null when there is none. */
export function cleanShiftName(name: string | null | undefined): string | null {
  const trimmed = (name ?? '').trim();
  return trimmed === '' ? null : trimmed;
}

/** `Night shift · 18:00 – 06:00`, or just the times when the shift has no name. */
export function shiftHeading(name: string | null | undefined, times: string): string {
  const shown = cleanShiftName(name);
  return shown ? `${shown} · ${times}` : times;
}

/**
 * Every shift the station runs, with where it stands on this day: the ones opened (in the order
 * they run) and the ones not opened yet. A shift opened from a template that has since been taken
 * out is still listed, by its own name.
 */
export function dayShiftStatus(
  stationShifts: readonly StationShift[],
  dayShifts: readonly DayShift[],
): ShiftStatusItem[] {
  const items: ShiftStatusItem[] = [];
  const seen = new Set<string>();
  for (const shift of dayShifts) {
    if (shift.shiftTemplateId) seen.add(shift.shiftTemplateId);
    const fromStation = stationShifts.find((item) => item.id === shift.shiftTemplateId)?.name;
    items.push({
      key: shift.id,
      name: cleanShiftName(shift.shiftTemplateName) ?? cleanShiftName(fromStation),
      status: shiftStatusWords(shift.state),
      startsAt: shift.plannedStartAt,
    });
  }
  const waiting = stationShifts
    .filter((shift) => !seen.has(shift.id))
    .map<ShiftStatusItem>((shift) => ({
      key: shift.id,
      name: cleanShiftName(shift.name),
      status: NOT_STARTED,
      startsAt: null,
    }));
  // Opened shifts first, in the order they run; the ones still to come follow, as the station lists them.
  items.sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? ''));
  return [...items, ...waiting];
}

/** `Day shift: Closed · Night shift: Not started`. A shift with no name is counted, not named. */
export function dayShiftStatusLine(items: readonly ShiftStatusItem[]): string {
  let unnamed = 0;
  return items
    .map((item) => {
      if (item.name) return `${item.name}: ${item.status}`;
      unnamed += 1;
      return `Shift ${unnamed}: ${item.status}`;
    })
    .join(' · ');
}

/** The status line is only worth showing when the day has, or the station runs, more than one shift. */
export function showsDayShiftStatus(items: readonly ShiftStatusItem[]): boolean {
  return items.length >= 2;
}

/** `06:00 – 18:00` from a shift's start time (`HH:MM`) and length; empty when it has no start time. */
export function templateTimes(
  startTime: string | null | undefined,
  durationMinutes: number,
): string {
  const match = /^(\d{2}):(\d{2})/.exec(startTime ?? '');
  if (!match || !Number.isFinite(durationMinutes) || durationMinutes <= 0) return '';
  const start = Number(match[1]) * 60 + Number(match[2]);
  const end = (start + Math.round(durationMinutes)) % (24 * 60);
  const text = (minutes: number) =>
    `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  return `${text(start)} – ${text(end)}`;
}
