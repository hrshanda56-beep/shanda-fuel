import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeSelection } from '@/modules/context/persistence';

const ORG = '00000000-0000-4000-8000-0000000000a1';
const STATION_1 = '00000000-0000-4000-8000-0000000000c1';
const STATION_2 = '00000000-0000-4000-8000-0000000000c2';

const resolve = vi.hoisted(() => vi.fn());
const validate = vi.hoisted(() => vi.fn());
const homeRoute = vi.hoisted(() => vi.fn());
vi.mock('@/modules/context/queries', () => ({
  resolveCurrentContext: resolve,
  validateRequestedContext: validate,
  discoverAvailableContext: vi.fn(),
  filterAuthorizedContextRows: vi.fn(),
}));

vi.mock('@/design-system/navigation-server', () => ({ homeRouteForContext: homeRoute }));

import { GET, POST } from './route';

const resolution = (stationId: string) => ({
  available: { organisations: [] },
  current: { organisationId: ORG, stationId, allStations: false },
  route: { pathname: '/inventory', policy: {} },
  persistedContextInvalid: false,
});

const get = (query: string, cookie?: string) =>
  GET(
    new Request(`http://localhost/api/context?pathname=/inventory&${query}`, {
      headers: cookie ? { cookie: `shanda-fuel-context=${cookie}` } : {},
    }),
  );

describe('GET /api/context saves a station named in the address (A1)', () => {
  beforeEach(() => resolve.mockReset());

  it('saves the station when none is saved yet', async () => {
    resolve.mockResolvedValue(resolution(STATION_1));
    const response = await get(`tenantId=${ORG}&stationId=${STATION_1}`);
    expect(response.headers.get('set-cookie')).toContain('shanda-fuel-context=');
  });

  it('replaces a saved station that differs', async () => {
    resolve.mockResolvedValue(resolution(STATION_1));
    const old = encodeSelection({ organisationId: ORG, stationId: STATION_2, allStations: false });
    const response = await get(`tenantId=${ORG}&stationId=${STATION_1}`, old);
    expect(response.headers.get('set-cookie')).toContain('shanda-fuel-context=');
  });

  it('does not rewrite the cookie when it already matches', async () => {
    resolve.mockResolvedValue(resolution(STATION_1));
    const same = encodeSelection({ organisationId: ORG, stationId: STATION_1, allStations: false });
    const response = await get(`tenantId=${ORG}&stationId=${STATION_1}`, same);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('leaves the saved choice alone when the address names no station', async () => {
    resolve.mockResolvedValue(resolution(STATION_2));
    const response = await get(`tenantId=${ORG}`);
    expect(response.headers.get('set-cookie')).toBeNull();
  });
});

describe('POST /api/context answers the home page only when asked (sign-in picker)', () => {
  const selection = { organisationId: ORG, stationId: STATION_1, allStations: false };
  const post = (body: Record<string, unknown>) =>
    POST(
      new Request('http://localhost/api/context', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pathname: '/', selection, ...body }),
      }),
    );

  beforeEach(() => {
    validate.mockReset().mockResolvedValue(selection);
    homeRoute.mockReset().mockResolvedValue('/my-shift');
  });

  it('includes the home page for the saved choice', async () => {
    const response = await post({ includeHome: true });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      data: { current: selection, home: '/my-shift' },
    });
    expect(homeRoute).toHaveBeenCalledWith(expect.any(Request), selection);
    expect(response.headers.get('set-cookie')).toContain('shanda-fuel-context=');
  });

  it('skips the extra lookup for an ordinary station switch', async () => {
    const response = await post({});
    await expect(response.json()).resolves.toEqual({ data: { current: selection } });
    expect(homeRoute).not.toHaveBeenCalled();
  });
});
