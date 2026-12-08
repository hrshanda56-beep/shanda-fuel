import { describe, expect, it } from 'vitest';

import { auditMetaLine } from './audit-row-text';

const item = { occurredAt: '2026-12-07T16:13:00.000Z', who: 'Tendai' };

describe('Activity log row time', () => {
  it('shows the station clock (18:13), not UTC (16:13)', () => {
    const line = auditMetaLine(item, 'Forecourt', 'Africa/Harare', 'Africa/Harare');
    expect(line).toBe('Forecourt · by Tendai · 7 Dec 2026, 18:13');
    expect(line).not.toContain('16:13');
  });

  it('falls back to Africa/Harare when the station zone is missing or unreadable', () => {
    for (const zone of [undefined, null, '', 'Not/AZone']) {
      const line = auditMetaLine(item, '', zone, 'Africa/Harare');
      expect(line).toContain('18:13');
      expect(line).not.toContain('16:13');
    }
  });
});
