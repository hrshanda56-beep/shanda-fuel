import { describe, expect, it } from 'vitest';

import { reportScopeLabel } from './scope-label';

const stations = [
  { id: '7e100000-0000-4000-8000-000000010000', name: 'TEI Oils Harare Road' },
  { id: '7e100000-0000-4000-8000-000000011000', name: 'TEI Oils Mutare Highway' },
];

describe('report scope label', () => {
  it('says All stations when no station filter is set', () => {
    expect(reportScopeLabel([], stations)).toBe('All stations');
  });

  it('names the filtered station or stations', () => {
    expect(reportScopeLabel([stations[0]!.id], stations)).toBe('TEI Oils Harare Road');
    expect(
      reportScopeLabel(
        stations.map((s) => s.id),
        stations,
      ),
    ).toBe('TEI Oils Harare Road, TEI Oils Mutare Highway');
  });

  it('falls back to a count when the stations are not in the list', () => {
    expect(reportScopeLabel(['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'], stations)).toBe('1 station');
  });
});
