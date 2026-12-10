import { describe, expect, it } from 'vitest';

import {
  METERS_UNREAD_LEAD,
  metersUnreadMessage,
  priceReadingsHref,
  readMetersUnread,
  readReturnPath,
  returnLabel,
} from './price-readings';

describe('the "read the meters first" refusal', () => {
  it('is recognised again from its own wording, with the pumps named', () => {
    const message = metersUnreadMessage('pump 2 (nozzle 1), pump 3 (nozzle 2)');
    expect(message.startsWith(METERS_UNREAD_LEAD)).toBe(true);
    expect(readMetersUnread(message)).toEqual({ pumps: 'pump 2 (nozzle 1), pump 3 (nozzle 2)' });
  });

  it('is still recognised when the pumps are not named', () => {
    expect(readMetersUnread(`${METERS_UNREAD_LEAD} Something else.`)).toEqual({ pumps: null });
  });

  it('is not mistaken for any other refusal', () => {
    expect(readMetersUnread(undefined)).toBeNull();
    expect(readMetersUnread('That already exists.')).toBeNull();
  });
});

describe('the way to the meters and the way back', () => {
  it('carries the page to come back to and the station choice', () => {
    const keep = new URLSearchParams('legalEntityId=le-1&stationId=st-1&tab=stations');
    const href = priceReadingsHref({ back: '/settings?tab=stations&focus=prices', keep });
    const url = new URL(href, 'https://example.test');
    expect(url.pathname).toBe('/operations/daily/price-change');
    expect(url.searchParams.get('legalEntityId')).toBe('le-1');
    expect(url.searchParams.get('stationId')).toBe('st-1');
    expect(url.searchParams.get('tab')).toBeNull();
    expect(readReturnPath(url.search)).toBe('/settings?tab=stations&focus=prices');
  });

  it('never sends the person to another site', () => {
    expect(priceReadingsHref({ back: 'https://evil.example' })).toBe(
      '/operations/daily/price-change',
    );
    expect(readReturnPath('?back=%2F%2Fevil.example')).toBeNull();
    expect(readReturnPath('?back=%5Cevil')).toBeNull();
    expect(readReturnPath('')).toBeNull();
  });

  it('names the place the link leads to', () => {
    expect(returnLabel('/settings?tab=stations')).toBe('Back to Settings');
    expect(returnLabel('/operations/daily')).toBe('Go back');
  });
});
