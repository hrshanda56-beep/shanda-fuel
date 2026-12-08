/**
 * The oldest day anything can be recorded for, and the oldest day a price can start on.
 * Nothing before this date is allowed, whatever the station start date says. Station-local
 * `YYYY-MM-DD`. This is the one place the date is written down: the server checks and the screens
 * both read it from here.
 */
export const RECORDING_FLOOR_DATE = '2026-01-01';

/** The oldest day this station can record: the later of its start date and the floor. */
export function earliestRecordableDay(goLiveDate: string | null | undefined): string {
  return goLiveDate && goLiveDate > RECORDING_FLOOR_DATE ? goLiveDate : RECORDING_FLOOR_DATE;
}

/** True when a station start date is earlier than the floor, so the floor is what applies. */
export function startDateIsBeforeFloor(goLiveDate: string | null | undefined): boolean {
  return Boolean(goLiveDate && goLiveDate < RECORDING_FLOOR_DATE);
}

export const FLOOR_NOTE =
  'Days before 01 Jan 2026 cannot be recorded, so 01 Jan 2026 is used as the earliest day.';
