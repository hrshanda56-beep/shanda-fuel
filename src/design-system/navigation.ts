import type { IconName } from './icons';

/**
 * Product Shell navigation model.
 *
 * This is the one product-destination registry. Sidebar entries, the command
 * palette, and future breadcrumb integration all consume the same typed
 * labels, routes, icons, groups, and availability semantics.
 *
 * Everything here is presentation. Visibility comes from a projection the
 * authorization layer supplies; the server remains authoritative for access.
 */

export type NavigationKey =
  | 'my-shift'
  | 'today'
  | 'daily-operations'
  | 'reconciliations'
  | 'inventory'
  | 'finance-home'
  | 'cash'
  | 'settlements'
  | 'customers'
  | 'staff-benefit'
  | 'suppliers'
  | 'transporters'
  | 'purchasing'
  | 'expenses'
  | 'sales-documents'
  | 'noic-memo'
  | 'sord-numbers'
  | 'customer-loads'
  | 'release-notes'
  | 'release-register'
  | 'release-authority'
  | 'profitability'
  | 'fuel-deliveries'
  | 'payments-due'
  | 'reports'
  | 'zera-returns'
  | 'settings';

export type NavigationSectionKey =
  | 'my-shift'
  | 'today'
  | 'operations'
  | 'finance'
  | 'logistics'
  | 'suppliers'
  | 'reports'
  | 'settings';

export type NavigationProjection = {
  key: NavigationKey;
  visible: boolean;
  enabled: boolean;
  /** Set on the one entry that is this person's own landing page (decided from permissions). */
  home?: boolean;
};

type NavigationDestination =
  /** A route that works without a station in the path. */
  | { kind: 'route'; path: string }
  /** A route under /stations/[stationId]/…; needs a station in context. */
  | { kind: 'station-route'; segment: string }
  /** A planned area without a screen yet. */
  | { kind: 'wip'; message?: string };

export type NavigationItem = {
  key: NavigationKey;
  label: string;
  searchLabel: string;
  icon: IconName;
  destination: NavigationDestination;
  availability: 'active' | 'station-context' | 'planned';
  /** Pathnames that count as "inside" this item, for current-route indication. */
  match: readonly RegExp[];
};

export type NavigationSection = {
  key: NavigationSectionKey;
  label: string;
  icon: IconName;
  items: readonly NavigationItem[];
  /** Settings sits apart at the foot of the navigation. */
  placement?: 'end';
};

export const navigationSections: readonly NavigationSection[] = [
  {
    key: 'my-shift',
    label: 'My shift',
    icon: 'today',
    items: [
      {
        key: 'my-shift',
        label: 'My shift',
        searchLabel: 'My shift',
        icon: 'today',
        destination: { kind: 'route', path: '/my-shift' },
        availability: 'active',
        match: [/^\/my-shift(\/|$)/],
      },
    ],
  },
  {
    key: 'today',
    label: 'Today',
    icon: 'today',
    items: [
      {
        key: 'today',
        label: 'Today',
        searchLabel: 'Today',
        icon: 'today',
        destination: { kind: 'route', path: '/' },
        availability: 'active',
        match: [/^\/$/],
      },
    ],
  },
  {
    key: 'operations',
    label: 'Retail',
    icon: 'fuel',
    items: [
      {
        key: 'daily-operations',
        label: 'Daily operations',
        searchLabel: 'Daily operations',
        icon: 'fuel',
        destination: { kind: 'route', path: '/operations/daily' },
        availability: 'active',
        match: [/^\/operations\/daily(\/|$)/],
      },
      {
        key: 'reconciliations',
        label: 'Reconciliations',
        searchLabel: 'Reconciliations',
        icon: 'scale',
        destination: { kind: 'station-route', segment: 'reconciliations' },
        availability: 'station-context',
        match: [
          /^\/operations\/reconciliations(\/|$)/,
          /^\/stations\/[^/]+\/reconciliations(\/|$)/,
        ],
      },
      {
        key: 'inventory',
        label: 'Inventory',
        searchLabel: 'Inventory',
        icon: 'tank',
        destination: { kind: 'route', path: '/inventory/valuation' },
        availability: 'active',
        match: [/^\/inventory(?!\/deliveries)(\/|$)/],
      },
      {
        key: 'fuel-deliveries',
        label: 'Fuel deliveries',
        searchLabel: 'Fuel deliveries',
        icon: 'truck',
        destination: { kind: 'route', path: '/inventory/deliveries' },
        availability: 'active',
        match: [/^\/inventory\/deliveries(\/|$)/],
      },
    ],
  },
  {
    key: 'finance',
    label: 'Finance',
    icon: 'wallet',
    items: [
      {
        key: 'finance-home',
        label: 'Finance overview',
        searchLabel: 'Finance overview',
        icon: 'wallet',
        destination: { kind: 'route', path: '/finance' },
        availability: 'active',
        match: [/^\/finance(\/|$)/],
      },
      {
        key: 'cash',
        label: 'Cash & Banking',
        searchLabel: 'Cash & Banking',
        icon: 'bank',
        destination: { kind: 'station-route', segment: 'cash' },
        availability: 'station-context',
        match: [/^\/cash(\/|$)/, /^\/stations\/[^/]+\/cash(\/|$)/],
      },
      {
        key: 'settlements',
        label: 'Provider payouts',
        searchLabel: 'Provider payouts',
        icon: 'card',
        destination: { kind: 'station-route', segment: 'settlements' },
        availability: 'station-context',
        match: [/^\/settlements(\/|$)/, /^\/stations\/[^/]+\/settlements(\/|$)/],
      },
      {
        key: 'expenses',
        label: 'Expenses',
        searchLabel: 'Expenses',
        icon: 'dollar',
        destination: { kind: 'route', path: '/expenses' },
        availability: 'active',
        match: [/^\/expenses(\/|$)/],
      },
      {
        key: 'sales-documents',
        label: 'Quotes & invoices',
        searchLabel: 'Quotes & invoices',
        icon: 'receipt',
        destination: { kind: 'route', path: '/sales-documents' },
        availability: 'active',
        match: [/^\/sales-documents(\/|$)/],
      },
      {
        key: 'profitability',
        label: 'Profits',
        searchLabel: 'Profits',
        icon: 'chart',
        destination: { kind: 'route', path: '/profitability' },
        availability: 'active',
        match: [/^\/profitability(\/|$)/],
      },
      {
        key: 'customers',
        label: 'Customers',
        searchLabel: 'Customers',
        icon: 'users',
        destination: { kind: 'route', path: '/customers' },
        availability: 'active',
        match: [/^\/customers(?!\/account-controls|\/staff-benefit)(\/|$)/],
      },
      {
        key: 'staff-benefit',
        label: 'Staff fuel benefit',
        searchLabel: 'Staff fuel benefit',
        icon: 'nozzle',
        destination: { kind: 'route', path: '/customers/staff-benefit' },
        availability: 'active',
        match: [/^\/customers\/staff-benefit(\/|$)/],
      },
    ],
  },
  {
    key: 'logistics',
    label: 'Logistics',
    icon: 'truck',
    // One screen with tabs: each entry is a tab of it, told apart by navigationLocation().
    items: [
      {
        key: 'noic-memo',
        label: 'NOIC memo',
        searchLabel: 'NOIC memo',
        icon: 'clipboard-check',
        destination: { kind: 'route', path: '/release-notes?tab=memo' },
        availability: 'active',
        match: [/^\/release-notes\?tab=memo$/],
      },
      {
        key: 'sord-numbers',
        label: 'S-ORD numbers',
        searchLabel: 'S-ORD numbers',
        icon: 'drop',
        destination: { kind: 'route', path: '/release-notes?tab=sord' },
        availability: 'active',
        match: [/^\/release-notes\?tab=sord$/],
      },
      {
        key: 'release-notes',
        label: 'Release notes',
        searchLabel: 'Release notes',
        icon: 'receipt',
        destination: { kind: 'route', path: '/release-notes' },
        availability: 'active',
        match: [/^\/release-notes(\/|$)/],
      },
      {
        key: 'customer-loads',
        label: 'Customer deliveries',
        searchLabel: 'Customer deliveries',
        icon: 'arrows',
        destination: { kind: 'route', path: '/release-notes?tab=loads' },
        availability: 'active',
        match: [/^\/release-notes\?tab=loads$/],
      },
      {
        key: 'release-register',
        label: 'Depots, trucks & drivers',
        searchLabel: 'Depots, trucks & drivers',
        icon: 'truck',
        destination: { kind: 'route', path: '/release-notes?tab=register' },
        availability: 'active',
        match: [/^\/release-notes\?tab=register$/],
      },
      {
        key: 'release-authority',
        label: 'Stamp & signatures',
        searchLabel: 'Stamp & signatures',
        icon: 'user-check',
        destination: { kind: 'route', path: '/release-notes?tab=authority' },
        availability: 'active',
        match: [/^\/release-notes\?tab=authority$/],
      },
    ],
  },
  {
    key: 'suppliers',
    label: 'Suppliers',
    icon: 'factory',
    items: [
      {
        key: 'suppliers',
        label: 'Suppliers',
        searchLabel: 'Suppliers',
        icon: 'factory',
        destination: { kind: 'route', path: '/suppliers' },
        availability: 'active',
        match: [/^\/suppliers(?!\/(due|transporters)(\/|$))(\/|$)/],
      },
      {
        key: 'transporters',
        label: 'Transporters',
        searchLabel: 'Transporters',
        icon: 'truck',
        destination: { kind: 'route', path: '/suppliers/transporters' },
        availability: 'active',
        match: [/^\/suppliers\/transporters(\/|$)/],
      },
      {
        key: 'payments-due',
        label: 'Payments due',
        searchLabel: 'Payments due',
        icon: 'calendar',
        destination: { kind: 'route', path: '/suppliers/due' },
        availability: 'active',
        match: [/^\/suppliers\/due(\/|$)/],
      },
      {
        key: 'purchasing',
        label: 'Purchase orders',
        searchLabel: 'Purchase orders',
        icon: 'clipboard-check',
        destination: { kind: 'route', path: '/purchasing' },
        availability: 'active',
        match: [/^\/purchasing(\/|$)/],
      },
    ],
  },
  {
    key: 'reports',
    label: 'Reports',
    icon: 'chart',
    items: [
      {
        key: 'reports',
        label: 'All reports',
        searchLabel: 'All reports',
        icon: 'chart',
        destination: { kind: 'route', path: '/reports' },
        availability: 'active',
        // The ZERA return has its own entry below, so it does not light up this one.
        match: [/^\/reports(?!\/zera-return)(\/|$)/],
      },
      {
        key: 'zera-returns',
        label: 'ZERA Returns',
        searchLabel: 'ZERA Returns',
        icon: 'clipboard-check',
        destination: { kind: 'route', path: '/reports/zera-return' },
        availability: 'active',
        match: [/^\/reports\/zera-return(\/|$)/],
      },
    ],
  },
  {
    key: 'settings',
    label: 'Settings',
    icon: 'settings',
    placement: 'end',
    items: [
      {
        key: 'settings',
        label: 'Settings',
        searchLabel: 'Settings',
        icon: 'settings',
        destination: { kind: 'route', path: '/settings' },
        availability: 'active',
        match: [/^\/settings(\/|$)/],
      },
    ],
  },
];

/**
 * Presentation contract only. A1/platform authorization maps canonical
 * permissions to these stable UI keys before the projection reaches AppShell.
 */
export const syntheticNavigationProjection: readonly NavigationProjection[] = navigationSections
  .flatMap((section) => section.items)
  // My Shift is the attendant's own destination, never part of the management preview.
  .filter((item) => item.key !== 'my-shift')
  .map((item) => ({ key: item.key, visible: true, enabled: true }));

/* Home page --------------------------------------------------------------- */

/** The page someone lands on: their own workspace, or Today for everyone else. */
export type HomeRoute = '/my-shift' | '/finance' | '/';

/**
 * Where this person's home is, from the same permission projection the menu uses. Someone whose
 * work is only shift and meter readings lands on My Shift; finance sign-off without running the
 * day lands on the Finance overview. Sending people here directly, instead of to Today and then
 * redirecting, saves a whole page load. It grants nothing: every page still authorises itself.
 */
export function homeRouteFor(
  projection: readonly NavigationProjection[] | null | undefined,
): HomeRoute {
  if (projection?.some((entry) => entry.key === 'my-shift' && entry.visible)) return '/my-shift';
  if (projection?.some((entry) => entry.key === 'finance-home' && entry.visible && entry.home))
    return '/finance';
  return '/';
}

/** The navigation key of a home route, for finding its link in the menu. */
export function homeNavigationKey(home: HomeRoute): NavigationKey {
  return home === '/my-shift' ? 'my-shift' : home === '/finance' ? 'finance-home' : 'today';
}

/* Work context ------------------------------------------------------------ */

/**
 * Identifiers the current URL already carries. Navigation forwards them so
 * moving between areas keeps the same tenant/station scope. They are not
 * grants: every page and API re-validates them server-side.
 */
export type WorkContext = {
  tenantId?: string;
  legalEntityId?: string;
  stationId?: string;
  allStations?: boolean;
};

const FORWARDED_PARAMS = ['tenantId', 'legalEntityId'] as const;

export function readWorkContext(
  pathname: string | null,
  searchParams: Pick<URLSearchParams, 'get'> | null,
): WorkContext {
  const context: WorkContext = {};
  for (const name of FORWARDED_PARAMS) {
    const value = searchParams?.get(name);
    if (value) context[name] = value;
  }
  const stationInPath = pathname?.match(/^\/stations\/([^/]+)/)?.[1];
  const stationId = stationInPath ? safeDecode(stationInPath) : searchParams?.get('stationId');
  const all = searchParams?.get('allStations');
  if (all === 'true' || all === '1') context.allStations = true;
  else if (stationId) context.stationId = stationId;
  return context;
}

/** Retain the server-validated scope when a same-organisation link supplies only part of it. */
export function navigationWorkContext(
  pathname: string | null,
  params: URLSearchParams,
  validated?: WorkContext,
): WorkContext {
  const explicit = readWorkContext(pathname, params);
  if (!Object.keys(explicit).length && !params.has('allStations')) return validated ?? explicit;
  if (
    validated &&
    explicit.tenantId === validated.tenantId &&
    !explicit.stationId &&
    !params.has('allStations') &&
    (!explicit.legalEntityId || explicit.legalEntityId === validated.legalEntityId)
  )
    return { ...validated, ...explicit };
  if (
    validated &&
    !explicit.tenantId &&
    explicit.stationId &&
    explicit.stationId === validated.stationId
  )
    return { ...validated, ...explicit };
  return explicit;
}

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/* Resolution -------------------------------------------------------------- */

type ResolvedItemBase = Omit<NavigationItem, 'destination'>;

export type ResolvedNavigationItem =
  | (ResolvedItemBase & { state: 'link'; href: string })
  /** Opens the standard work-in-progress dialog; never navigates. */
  | (ResolvedItemBase & {
      state: 'wip';
      /** `planned`: no screen yet. `station`: the screen needs a station in context. */
      reason: 'planned' | 'station';
      feature: string;
      message?: string;
    })
  /** Projected as visible but not permitted: shown, not interactive. */
  | (ResolvedItemBase & { state: 'restricted' });

export type ResolvedNavigationSection = Omit<NavigationSection, 'items'> & {
  items: ResolvedNavigationItem[];
};

export function stationSelectionMessage(label: string) {
  return `${label} requires an authorised station. Use the shared context selector to choose one. Nothing has been changed.`;
}

export function resolveNavigationItem(
  item: NavigationItem,
  context: WorkContext,
  enabled = true,
): ResolvedNavigationItem {
  const { destination, ...rest } = item;
  if (!enabled) return { ...rest, state: 'restricted' };

  switch (destination.kind) {
    case 'wip':
      return {
        ...rest,
        state: 'wip',
        reason: 'planned',
        feature: item.label,
        message: destination.message,
      };
    case 'station-route': {
      if (context.allStations) {
        const path =
          destination.segment === 'reconciliations'
            ? '/operations/reconciliations'
            : `/${destination.segment}`;
        return { ...rest, state: 'link', href: withQuery(path, context, false) };
      }
      if (!context.stationId) {
        return {
          ...rest,
          state: 'wip',
          reason: 'station',
          feature: 'Station selection',
          message: stationSelectionMessage(item.label),
        };
      }
      const path = `/stations/${encodeURIComponent(context.stationId)}/${destination.segment}`;
      return { ...rest, state: 'link', href: withQuery(path, context, false) };
    }
    case 'route':
      return { ...rest, state: 'link', href: withQuery(destination.path, context, true) };
  }
}

function withQuery(destination: string, context: WorkContext, includeStation: boolean) {
  const [path = destination, own] = destination.split('?');
  const query = new URLSearchParams(own);
  for (const name of FORWARDED_PARAMS) {
    const value = context[name];
    if (value) query.set(name, value);
  }
  if (context.allStations) query.set('allStations', 'true');
  if (!context.allStations && includeStation && context.stationId)
    query.set('stationId', context.stationId);
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}

export function resolveNavigation(
  projection: readonly NavigationProjection[],
  context: WorkContext,
  sections: readonly NavigationSection[] = navigationSections,
): ResolvedNavigationSection[] {
  const byKey = new Map(projection.map((entry) => [entry.key, entry]));
  return sections.flatMap((section) => {
    const items = section.items.flatMap((item) => {
      const state = byKey.get(item.key);
      if (!state?.visible) return [];
      return [resolveNavigationItem(item, context, state.enabled)];
    });
    return items.length > 0 ? [{ ...section, items }] : [];
  });
}

/**
 * The phone bottom bar mirrors the desktop top-level groups: Today, Retail, Finance and
 * Logistics, with My Shift first for staff who have one. Suppliers, Reports and Settings live behind "More".
 */
const MOBILE_NAVIGATION_SECTIONS: readonly NavigationSectionKey[] = [
  'my-shift',
  'today',
  'operations',
  'finance',
  'logistics',
];

export type MobileNavigationItem = Extract<ResolvedNavigationItem, { state: 'link' }> & {
  mobileLabel: string;
};

/**
 * Selects the compact phone navigation from the already-authorized links.
 *
 * Each tab is a desktop group: it opens the first destination the person may use in that group and
 * is marked current for every page inside the group. It never turns a work-in-progress, restricted,
 * or station-less destination into a link, and never promotes other destinations to fill a gap.
 * Every destination stays reachable from the More menu.
 */
export function selectMobileNavigationItems(
  sections: readonly ResolvedNavigationSection[],
): MobileNavigationItem[] {
  return MOBILE_NAVIGATION_SECTIONS.flatMap((sectionKey) => {
    const section = sections.find((entry) => entry.key === sectionKey);
    const first = section?.items.find((item) => item.state === 'link');
    if (!section || !first || first.state !== 'link') return [];
    return [
      {
        ...first,
        key: section.key as NavigationKey,
        icon: section.icon,
        match: section.items.flatMap((item) => item.match),
        mobileLabel: section.label,
      },
    ];
  });
}

/**
 * What `match` patterns are tested against: the pathname, plus the tab on the one screen whose
 * tabs are separate menu entries (Release notes).
 */
export function navigationLocation(pathname: string | null, search: string): string | null {
  if (pathname !== '/release-notes') return pathname;
  const tab = new URLSearchParams(search).get('tab');
  return tab ? `${pathname}?tab=${tab}` : pathname;
}

export function isNavigationItemActive(
  item: Pick<NavigationItem, 'match'>,
  pathname: string | null,
): boolean {
  if (!pathname) return false;
  return item.match.some((pattern) => pattern.test(pathname));
}

/** A section with one destination of the same name renders as a single link, not a group. */
export function isSingleDestinationSection(section: {
  label: string;
  items: readonly { label: string }[];
}) {
  return section.items.length === 1 && section.items[0]!.label === section.label;
}
