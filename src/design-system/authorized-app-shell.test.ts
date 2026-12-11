import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getServerShellAccess: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock('next/headers', () => ({ headers: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('./app-shell', () => ({
  AppShell: (props: Record<string, unknown>) => props,
}));
vi.mock('./navigation-projection', () => ({ emptyNavigationProjection: [] }));
vi.mock('./navigation-server', () => ({
  getServerShellAccess: mocks.getServerShellAccess,
}));
vi.mock('./entry/entry-shell', () => ({ EntryShell: () => null }));
vi.mock('./entry/workplace-views', () => ({ NoWorkplace: () => null }));

import { AuthorizedAppShell } from './authorized-app-shell';

const access = {
  status: 'ready' as const,
  projection: [],
  current: {
    organisationId: 'tenant-1',
    stationId: 'station-1',
    allStations: false,
  },
};

describe('authorized app shell request-local reuse', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('does not resolve the shell a second time when a parent already verified it', async () => {
    const result = await AuthorizedAppShell({ children: null, shellAccess: access });

    expect(mocks.getServerShellAccess).not.toHaveBeenCalled();
    expect(result.props.children).toMatchObject({
      props: {
        navigationProjection: [],
        authProvider: 'CLERK',
        navigationContext: { tenantId: 'tenant-1', stationId: 'station-1' },
      },
    });
  });

  it('retains the standalone shell resolution path for other pages', async () => {
    mocks.getServerShellAccess.mockResolvedValue(access);

    await AuthorizedAppShell({ children: null });

    expect(mocks.getServerShellAccess).toHaveBeenCalledTimes(1);
  });
});

it('forwards the verified discovery snapshot to all shell descendants', async () => {
  const resolution = {
    available: { organisations: [] },
    current: access.current,
    route: {
      pathname: '/',
      policy: {
        legalEntity: 'optional' as const,
        station: 'optional' as const,
        allStationsAllowed: true,
      },
    },
    persistedContextInvalid: false,
  };
  const result = await AuthorizedAppShell({
    children: null,
    shellAccess: { ...access, resolution },
  });
  expect(result.props.resolution).toBe(resolution);
});

it('sends a shift-only person to My Shift for the same station', async () => {
  mocks.redirect.mockImplementation(() => {
    throw new Error('redirected');
  });
  await expect(
    AuthorizedAppShell({
      children: null,
      shellAccess: {
        ...access,
        current: { ...access.current, legalEntityId: 'entity-1' },
        projection: [{ key: 'my-shift', visible: true, enabled: true }],
      },
    }),
  ).rejects.toThrow('redirected');
  expect(mocks.redirect).toHaveBeenCalledWith(
    '/my-shift?tenantId=tenant-1&legalEntityId=entity-1&stationId=station-1',
  );
  mocks.redirect.mockReset();
});

it('lets My Shift itself render for a shift-only person', async () => {
  const result = await AuthorizedAppShell({
    children: null,
    attendantHome: true,
    shellAccess: { ...access, projection: [{ key: 'my-shift', visible: true, enabled: true }] },
  });
  expect(mocks.redirect).not.toHaveBeenCalled();
  expect(result.props.resolution).toBeUndefined();
});
