import { describe, expect, it } from 'vitest';

import {
  homeNavigationKey,
  homeRouteFor,
  isNavigationItemActive,
  isSingleDestinationSection,
  navigationLocation,
  navigationSections,
  readWorkContext,
  navigationWorkContext,
  resolveNavigation,
  resolveNavigationItem,
  selectMobileNavigationItems,
  syntheticNavigationProjection,
  type NavigationProjection,
} from './navigation';

const allItems = navigationSections.flatMap((section) => section.items);
const item = (key: string) => allItems.find((entry) => entry.key === key)!;

describe('grouped navigation model', () => {
  it('follows the locked business grouping', () => {
    expect(navigationSections.map((section) => section.label)).toEqual([
      'My shift',
      'Today',
      'Retail',
      'Finance',
      'Logistics',
      'Suppliers',
      'Reports',
      'Settings',
    ]);
  });

  it('renders single-destination sections as links and multi-item sections as groups', () => {
    expect(
      navigationSections.filter((s) => !isSingleDestinationSection(s)).map((s) => s.key),
    ).toEqual(['operations', 'finance', 'logistics', 'suppliers', 'reports']);
  });

  it('uses unique keys so projections are unambiguous', () => {
    const keys = allItems.map((entry) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('navigation projection', () => {
  it('hides items that are not visible and drops empty sections', () => {
    const projection: NavigationProjection[] = syntheticNavigationProjection.map((entry) =>
      entry.key === 'finance-home' ||
      entry.key === 'cash' ||
      entry.key === 'settlements' ||
      entry.key === 'expenses' ||
      entry.key === 'sales-documents' ||
      entry.key === 'profitability' ||
      entry.key === 'customers' ||
      entry.key === 'staff-benefit'
        ? { ...entry, visible: false }
        : entry,
    );
    const sections = resolveNavigation(projection, {});
    expect(sections.map((section) => section.key)).not.toContain('finance');
  });

  it('keeps permitted-but-disabled items visible as restricted, never as links', () => {
    const projection = syntheticNavigationProjection.map((entry) =>
      entry.key === 'reports' ? { ...entry, enabled: false } : entry,
    );
    const reports = resolveNavigation(projection, {}).find((s) => s.key === 'reports')!.items[0]!;
    expect(reports.state).toBe('restricted');
    expect('href' in reports).toBe(false);
  });

  it('does not interpret raw permission identifiers in the design system', () => {
    expect(
      syntheticNavigationProjection.every((entry) => 'key' in entry && !('permission' in entry)),
    ).toBe(true);
  });
});

describe('navigation destinations', () => {
  const resolved = (context = {}) =>
    resolveNavigation(syntheticNavigationProjection, context).flatMap((section) => section.items);
  const find = (key: string, context = {}) => resolved(context).find((entry) => entry.key === key)!;

  it('keeps Customers active in Finance and Settings as a real page', () => {
    expect(find('customers')).toMatchObject({ state: 'link', href: '/customers' });
    expect(find('settings')).toMatchObject({ state: 'link', href: '/settings' });
  });

  it('explains station selection when a station-scoped area has no station', () => {
    expect(find('cash')).toMatchObject({
      state: 'wip',
      reason: 'station',
      feature: 'Station selection',
    });
  });

  it('links station-scoped areas once a station is in context', () => {
    expect(find('cash', { stationId: 'st 1', tenantId: 't-1' })).toMatchObject({
      state: 'link',
      href: '/stations/st%201/cash?tenantId=t-1',
    });
  });

  it('forwards the current tenant, legal entity and station scope', () => {
    expect(
      find('reports', { tenantId: 't-1', legalEntityId: 'le-1', stationId: 's-1' }),
    ).toMatchObject({
      state: 'link',
      href: '/reports?tenantId=t-1&legalEntityId=le-1&stationId=s-1',
    });
    expect(find('today')).toMatchObject({ state: 'link', href: '/' });
  });

  it('uses one canonical label for navigation and page search', () => {
    expect(allItems.every((entry) => entry.label === entry.searchLabel)).toBe(true);
    expect(allItems.map((entry) => entry.searchLabel)).toEqual([
      'My shift',
      'Today',
      'Daily operations',
      'Reconciliations',
      'Inventory',
      'Fuel deliveries',
      'Finance overview',
      'Cash & Banking',
      'Provider payouts',
      'Expenses',
      'Quotes & invoices',
      'Profits',
      'Customers',
      'Staff fuel benefit',
      'NOIC memo',
      'S-ORD numbers',
      'Release notes',
      'Customer deliveries',
      'Depots, trucks & drivers',
      'Stamp & signatures',
      'Suppliers',
      'Transporters',
      'Payments due',
      'Purchase orders',
      'All reports',
      'ZERA Returns',
      'Settings',
    ]);
  });
});

describe('mobile navigation projection', () => {
  it('mirrors the desktop groups: Today, Retail, Finance and Logistics', () => {
    const items = selectMobileNavigationItems(resolveNavigation(syntheticNavigationProjection, {}));

    expect(items.map((entry) => [entry.key, entry.mobileLabel])).toEqual([
      ['today', 'Today'],
      ['operations', 'Retail'],
      ['finance', 'Finance'],
      ['logistics', 'Logistics'],
    ]);
    expect(items.map((entry) => entry.href)).toEqual([
      '/',
      '/operations/daily',
      '/finance',
      '/release-notes?tab=memo',
    ]);
    expect(items.every((entry) => entry.state === 'link')).toBe(true);
  });

  it('never exposes restricted or hidden destinations and does not backfill', () => {
    const projection = syntheticNavigationProjection.map((entry) => {
      if (entry.key === 'finance-home') return { ...entry, visible: true, enabled: false };
      if (entry.key === 'daily-operations') return { ...entry, visible: false };
      return entry;
    });
    const items = selectMobileNavigationItems(resolveNavigation(projection, {}));

    // Operations opens its next usable page; Finance has no usable first page, so it opens Cash.
    expect(items.map((entry) => entry.key)).toEqual([
      'today',
      'operations',
      'finance',
      'logistics',
    ]);
    expect(items.map((entry) => entry.href)).not.toContain('/operations/daily');
    expect(items.map((entry) => entry.href)).not.toContain('/finance');
  });
});

describe('work context', () => {
  it('reads forwarded identifiers from the URL and the station from the path first', () => {
    const params = new URLSearchParams('tenantId=t-1&stationId=query-station&other=x');
    expect(readWorkContext('/stations/path%20station/cash', params)).toEqual({
      tenantId: 't-1',
      stationId: 'path station',
    });
    expect(readWorkContext('/operations/daily', params)).toEqual({
      tenantId: 't-1',
      stationId: 'query-station',
    });
    expect(readWorkContext('/', null)).toEqual({});
  });
});

describe('current-route indication', () => {
  it.each([
    ['/', 'today'],
    ['/operations/daily', 'daily-operations'],
    ['/operations/reconciliations/abc/review', 'reconciliations'],
    ['/stations/demo/reconciliations/new', 'reconciliations'],
    ['/inventory/valuation/streams/t/p', 'inventory'],
    ['/stations/demo/cash', 'cash'],
    ['/stations/demo/settlements', 'settlements'],
    ['/customers', 'customers'],
    ['/suppliers', 'suppliers'],
    ['/suppliers/transporters', 'transporters'],
    ['/reports', 'reports'],
    ['/reports/sales', 'reports'],
    ['/reports/zera-return', 'zera-returns'],
  ])('%s marks %s as current', (pathname, key) => {
    const active = allItems.filter((entry) => isNavigationItemActive(entry, pathname));
    expect(active.map((entry) => entry.key)).toEqual([key]);
  });

  it.each([
    ['', 'release-notes'],
    ['?doc=abc', 'release-notes'],
    ['?new=1', 'release-notes'],
    ['?tab=memo&memo=new', 'noic-memo'],
    ['?tab=sord', 'sord-numbers'],
    ['?tab=loads', 'customer-loads'],
    ['?tab=register&tenantId=t', 'release-register'],
    ['?tab=authority', 'release-authority'],
  ])('/release-notes%s marks %s as current', (search, key) => {
    const location = navigationLocation('/release-notes', search);
    const active = allItems.filter((entry) => isNavigationItemActive(entry, location));
    expect(active.map((entry) => entry.key)).toEqual([key]);
  });

  it('keeps the tab and the work context together in a menu link', () => {
    expect(resolveNavigationItem(item('noic-memo'), { tenantId: 't-1' })).toMatchObject({
      href: '/release-notes?tab=memo&tenantId=t-1',
    });
  });

  it('does not mark Today for nested routes', () => {
    expect(isNavigationItemActive(item('today'), '/reports')).toBe(false);
    expect(isNavigationItemActive(item('today'), null)).toBe(false);
  });
});

it('preserves explicit all-stations navigation and never carries a stale station', () => {
  const context = readWorkContext(
    '/reports',
    new URLSearchParams('tenantId=t&allStations=true&stationId=old'),
  );
  expect(context).toEqual({ tenantId: 't', allStations: true });
  const items = navigationSections.flatMap((section) => section.items);
  for (const key of [
    'cash',
    'settlements',
    'reconciliations',
    'daily-operations',
    'finance-home',
    'customers',
  ]) {
    const item = items.find((row) => row.key === key)!;
    const result = resolveNavigationItem(item, context);
    expect(result.state).toBe('link');
    if (result.state === 'link') {
      expect(result.href).toContain('allStations=true');
      expect(result.href).not.toContain('stationId=');
      expect(result.href).not.toContain('/stations/');
    }
  }
});

it('keeps validated navigation scope for partial links without mixing explicit scope changes', () => {
  const selected = { tenantId: 'owner', legalEntityId: 'entity', stationId: 'station' };
  expect(
    navigationWorkContext('/customers', new URLSearchParams('tenantId=owner'), selected),
  ).toEqual(selected);
  expect(
    navigationWorkContext(
      '/reports',
      new URLSearchParams('tenantId=owner&allStations=true'),
      selected,
    ),
  ).toEqual({ tenantId: 'owner', allStations: true });
  expect(
    navigationWorkContext('/reports', new URLSearchParams('tenantId=other'), selected),
  ).toEqual({ tenantId: 'other' });
  expect(
    navigationWorkContext(
      '/reports',
      new URLSearchParams('tenantId=owner&stationId=new'),
      selected,
    ),
  ).toEqual({ tenantId: 'owner', stationId: 'new' });
});

describe('home page from the permission projection', () => {
  const projection = (entries: NavigationProjection[]) => entries;

  it('sends shift-only people to My Shift', () => {
    expect(
      homeRouteFor(
        projection([
          { key: 'my-shift', visible: true, enabled: true },
          { key: 'today', visible: false, enabled: false },
        ]),
      ),
    ).toBe('/my-shift');
  });

  it('sends finance sign-off people to the Finance overview', () => {
    expect(
      homeRouteFor(projection([{ key: 'finance-home', visible: true, enabled: true, home: true }])),
    ).toBe('/finance');
  });

  it('keeps everyone else on Today, including Finance without the home flag', () => {
    expect(homeRouteFor(projection([{ key: 'finance-home', visible: true, enabled: true }]))).toBe(
      '/',
    );
    expect(homeRouteFor(syntheticNavigationProjection)).toBe('/');
    expect(homeRouteFor(null)).toBe('/');
  });

  it('names the menu entry for each home page', () => {
    expect(homeNavigationKey('/my-shift')).toBe('my-shift');
    expect(homeNavigationKey('/finance')).toBe('finance-home');
    expect(homeNavigationKey('/')).toBe('today');
  });
});
