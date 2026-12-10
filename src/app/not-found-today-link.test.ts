import { describe, expect, it } from 'vitest';
import { todayLinkHref } from './not-found-today-link';

describe('Go to Today link', () => {
  it('keeps the company, legal entity and station', () => {
    expect(
      todayLinkHref({
        organisationId: 't1',
        legalEntityId: 'l1',
        stationId: 's1',
        allStations: false,
      }),
    ).toBe('/?tenantId=t1&legalEntityId=l1&stationId=s1');
  });
  it('keeps "all stations" instead of one station', () => {
    expect(todayLinkHref({ organisationId: 't1', legalEntityId: 'l1', allStations: true })).toBe(
      '/?tenantId=t1&legalEntityId=l1&allStations=true',
    );
  });
  it('is plain Today when nothing is chosen', () => {
    expect(todayLinkHref(null)).toBe('/');
    expect(todayLinkHref({})).toBe('/');
  });
});
