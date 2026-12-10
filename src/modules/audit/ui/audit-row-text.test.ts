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

import { datesInText, friendlyAction, friendlySubject } from './audit-row-text';

describe('Activity log wording', () => {
  it('replaces command-style labels, leaving stored values alone', () => {
    expect(friendlyAction('Submit production reconciliation')).toBe(
      'Submitted a reconciliation for approval',
    );
    expect(friendlyAction('Save variance explanations')).toBe('Saved variance explanations');
    expect(friendlyAction('Save cash declaration')).toBe('Saved cash declaration');
    expect(friendlyAction('Save expenses')).toBe('Saved expenses');
    expect(friendlyAction('Save payment allocations')).toBe('Saved payment allocations');
    expect(friendlyAction('Save meter readings')).toBe('Saved meter readings');
    expect(friendlyAction('Set attendants')).toBe('Set attendants');
  });

  it('turns any other "Save X" into "Saved X" and leaves the rest as it is', () => {
    expect(friendlyAction('Save price list')).toBe('Saved price list');
    expect(friendlyAction('Open business day')).toBe('Open business day');
  });

  it('writes dates in the app format, including inside server-built labels', () => {
    expect(datesInText('Day 2026-11-08 closed')).toBe('Day 8 Nov 2026 closed');
    expect(datesInText('At 2026-11-08T10:00:00Z')).toBe('At 2026-11-08T10:00:00Z');
    expect(friendlySubject('Reconciliation TEI Oils Harare Road, 2026-11-08')).toBe(
      'Reconciliation for TEI Oils Harare Road, 8 Nov 2026',
    );
    expect(friendlySubject('Reconciliation for X, 2026-11-08')).toBe(
      'Reconciliation for X, 8 Nov 2026',
    );
  });
});
