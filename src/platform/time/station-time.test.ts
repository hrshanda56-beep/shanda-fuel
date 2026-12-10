import { describe, expect, it } from 'vitest';
import { formatStationDateTime } from './station-time';

describe('formatStationDateTime', () => {
  const iso = '2026-12-07T15:53:00.000Z';
  it('shows the station clock, not UTC', () => {
    expect(formatStationDateTime(iso, 'Africa/Harare', 'Africa/Harare')).toBe('7 Dec 2026, 17:53');
  });
  it('falls back to Harare for a missing or bad zone', () => {
    expect(formatStationDateTime(iso, undefined, 'Africa/Harare')).toBe('7 Dec 2026, 17:53');
    expect(formatStationDateTime(iso, 'Not/AZone', 'Africa/Harare')).toBe('7 Dec 2026, 17:53');
  });
  it('adds the zone name only when the viewer is elsewhere', () => {
    expect(formatStationDateTime(iso, 'Africa/Harare', 'America/New_York')).toMatch(
      /^7 Dec 2026, 17:53 \S+/,
    );
  });
  it('returns an unreadable value as it came', () => {
    expect(formatStationDateTime('nope', 'Africa/Harare', 'Africa/Harare')).toBe('nope');
  });
});
