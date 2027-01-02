'use client';

import { ShellBackHost } from './shell-back';
import {
  NO_SEARCH_RESULTS,
  SEARCH_DEBOUNCE_MS,
  searchTerm,
  type SearchHit,
  type SearchResults,
} from '../modules/search/contracts';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react';

import { useT } from '../platform/i18n/client';
import { LanguageToggle } from './language-toggle';
import { AccountSignOutItem, type AccountAuthProvider } from './account-sign-out';
import { WorkInProgressDialog } from './dialogs';
import { ContextSelector } from './context-selector';
import { SignInReminder } from './sign-in-reminder';
import { useLocationSearch } from './location-search';
import { NeedsAttention, WipBadge, type AttentionItem } from './feedback';
import { SidebarTooltip } from './sidebar-tooltip';
import { BrandMark } from './brand-mark';
import { Icon } from './icons';
import { Modal } from './modal';
import { NotificationsBell } from './notifications-bell';
import {
  homeNavigationKey,
  homeRouteFor,
  isNavigationItemActive,
  isSingleDestinationSection,
  navigationLocation,
  navigationWorkContext,
  resolveNavigation,
  selectMobileNavigationItems,
  type MobileNavigationItem,
  type NavigationProjection,
  type ResolvedNavigationItem,
  type ResolvedNavigationSection,
  type WorkContext,
} from './navigation';
import { IconButton } from './primitives';
import {
  readSidebarCollapsed,
  setSidebarCollapsed,
  subscribeShellPreferences,
} from './shell-preferences';
import { rememberShell } from './shell-memory';
import { ThemeControl } from './theme-control';
import { applyThemePreference, readStoredThemePreference } from './theme';

/* Types -------------------------------------------------------------------- */

export type ShellContext = {
  organisation: string;
  station: string;
  businessDate: string;
  shift?: string;
  timeZone?: string;
};

export type ShellBreadcrumb = { label: string; href?: string };

export type ShellTask = {
  id: string;
  title: string;
  meta: string;
  href?: string;
};

export type AppShellProps = {
  children: ReactNode;
  /** Visibility per navigation key, projected by the authorization layer. */
  navigationProjection: readonly NavigationProjection[];
  /** The operating context the page works in, shown quietly above the content. */
  context?: ShellContext;
  navigationContext?: WorkContext;
  role?: string;
  userName?: string;
  /**
   * Server-selected sign-in provider. When omitted (previews, reference pages,
   * tests) the account menu offers no provider-backed Sign out. Local auth
   * surfaces can set `localAuth` to keep the development sign-out action.
   */
  authProvider?: AccountAuthProvider;
  /** Local/demo auth has no ClerkProvider and signs out through the dev route. */
  localAuth?: boolean;
  breadcrumbs?: readonly ShellBreadcrumb[];
  pageTitle?: string;
  pageSubtitle?: ReactNode;
  /** Synthetic or server-projected tasks assigned to the signed-in user. */
  openTasks?: readonly ShellTask[];
  /**
   * Server-decided items that need attention. When provided, the shell shows
   * a compact "Needs attention" entry. The shell never invents items.
   */
  attention?: { items: readonly AttentionItem[]; viewAll?: ReactNode };
  /** Render the redesign search control beside page content instead of the shell header. */
  searchPlacement?: 'header' | 'page' | 'none';
  /** Use a non-networked context label for isolated synthetic surfaces. */
  contextSelectorMode?: 'live' | 'static';
  /** Keep isolated surfaces inside their own route instead of linking to Today. */
  brandHref?: string;
};

type WipRequest = {
  feature: string;
  message?: string;
  returnFocus?: () => HTMLElement | null | undefined;
};
type ShellContextValue = { openSearch: () => void };
const ShellContext = createContext<ShellContextValue | null>(null);

/** Keep the active route visible while folding unrelated navigation groups. */
function closedGroupsForRoute(
  sections: readonly ResolvedNavigationSection[],
  pathname: string | null,
): ReadonlySet<string> {
  return new Set(
    sections
      .filter(
        (section) =>
          !isSingleDestinationSection(section) &&
          !section.items.some((item) => isNavigationItemActive(item, pathname)),
      )
      .map((s) => s.key),
  );
}

function pageTitleForRoute(
  sections: readonly ResolvedNavigationSection[],
  pathname: string | null,
): string | undefined {
  const current = sections
    .flatMap((section) => section.items)
    .find((item) => isNavigationItemActive(item, pathname));
  if (!current) return titleFromPath(pathname);
  // The reports list is "All reports" in the menu, but the page is simply Reports.
  if (current.key === 'reports') return 'Reports';
  return current.label;
}

/** A page outside the person's own menu still gets a heading, from the last readable URL part. */
function titleFromPath(pathname: string | null): string | undefined {
  const part = (pathname ?? '')
    .split('?')[0]!
    .split('/')
    .filter((segment) => segment && !/^[0-9a-f-]{8,}$/i.test(segment))
    .pop();
  if (!part) return undefined;
  const words = decodeURIComponent(part).replace(/[-_]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : undefined;
}

type ClosedGroupState = {
  pathname: string | null;
  sections: readonly ResolvedNavigationSection[];
  closedGroups: ReadonlySet<string>;
};

/* Shell -------------------------------------------------------------------- */

/**
 * The permanent Shanda Fuel application shell.
 *
 * - Desktop (≥ 64rem): persistent grouped sidebar; can collapse to an icon
 *   rail (remembered per device and applied before first paint).
 * - Tablet (768–1199px): a persistent icon rail keeps every destination
 *   reachable without taking content width from the workspace.
 * - Phone (<768px): a slim top bar opens the same grouped navigation in a
 *   drawer. Content keeps the full width.
 *
 * Navigation is presentation: visibility comes from `navigationProjection`
 * and every destination re-validates access on the server.
 */
export function AppShell({
  children,
  navigationProjection,
  context,
  navigationContext,
  role,
  userName,
  authProvider,
  localAuth = false,
  breadcrumbs = [],
  pageTitle: pageTitleOverride,
  pageSubtitle,
  openTasks,
  attention,
  searchPlacement = 'header',
  contextSelectorMode = 'live',
  brandHref,
}: AppShellProps) {
  const t = useT();
  const pathname = usePathname();
  const search = useLocationSearch();
  // The menu marks the current entry by this, so tabs listed as entries light up on their own.
  const location = navigationLocation(pathname, search);
  const workContext = useMemo(() => {
    const params = new URLSearchParams(search);
    return navigationWorkContext(pathname, params, navigationContext);
  }, [pathname, search, navigationContext]);
  const sections = useMemo(
    () => resolveNavigation(navigationProjection, workContext),
    [navigationProjection, workContext],
  );
  // The logo opens this person's own home page, not Today and then a redirect to it.
  const todayHref =
    brandHref ??
    findHref(sections, homeNavigationKey(homeRouteFor(navigationProjection))) ??
    findHref(sections, 'today') ??
    '/';
  const settingsHref = findHref(sections, 'settings');
  const shellMode = useShellMode();

  const collapsed = useSyncExternalStore(
    subscribeShellPreferences,
    readSidebarCollapsed,
    () => false,
  );
  const [closedGroupState, setClosedGroupState] = useState<ClosedGroupState>(() => ({
    pathname: location,
    sections,
    closedGroups: closedGroupsForRoute(sections, location),
  }));
  const closedGroups =
    closedGroupState.pathname === location && closedGroupState.sections === sections
      ? closedGroupState.closedGroups
      : closedGroupsForRoute(sections, location);
  const rail = shellMode === 'tablet' || (shellMode === 'desktop' && collapsed);
  const resolvedPageTitle = pageTitleOverride ?? pageTitleForRoute(sections, location);

  // False during server render and hydration, true once client handlers are live.
  const hydrated = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
  const [menuOpen, setMenuOpen] = useState(false);
  // The More drawer keeps every destination reachable in one tap and resets
  // any user-folded groups each time it opens.
  const [drawerClosedGroups, setDrawerClosedGroups] = useState<ReadonlySet<string>>(new Set());
  const toggleDrawerGroup = useCallback((key: string) => {
    setDrawerClosedGroups((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);
  const [attentionOpen, setAttentionOpen] = useState(false);
  const [tasksOpen, setTasksOpen] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [contextSelectorOpen, setContextSelectorOpen] = useState(false);
  const [wip, setWip] = useState<WipRequest | null>(null);
  const [contextLabel, setContextLabel] = useState<{
    station: string;
    parts: readonly string[];
  } | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const tabletMenuButtonRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const headerHidden = useHideOnScroll(headerRef);

  // Transparent at the top of the page, solid once content scrolls beneath it.
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const sync = () => {
      if (window.scrollY > 8) header.setAttribute('data-scrolled', '');
      else header.removeAttribute('data-scrolled');
    };
    sync();
    window.addEventListener('scroll', sync, { passive: true });
    return () => window.removeEventListener('scroll', sync);
  }, []);

  // The loading screen draws this same shell while the next page loads.
  useEffect(() => {
    rememberShell({ navigationProjection, navigationContext, role, userName, authProvider });
  }, [navigationProjection, navigationContext, role, userName, authProvider]);

  useEffect(() => {
    // AppShell can survive a soft route transition while the document head
    // init script does not run again. Re-apply the device preference whenever
    // the active route changes so the shell never falls back to system mode.
    applyThemePreference(readStoredThemePreference());
  }, [pathname]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const toggleGroup = useCallback(
    (key: string) =>
      setClosedGroupState((current) => {
        const base =
          current.pathname === location && current.sections === sections
            ? current.closedGroups
            : closedGroupsForRoute(sections, location);
        const next = new Set(base);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return { pathname: location, sections, closedGroups: next };
      }),
    [location, sections],
  );

  // From the desktop rail, a group opens the full sidebar with that group
  // expanded. The tablet rail has no wider state, so it opens the full menu.
  const expandRailGroup = useCallback(
    (key: string) => {
      if (shellMode === 'tablet') {
        setDrawerClosedGroups(new Set());
        setMenuOpen(true);
        return;
      }
      if (closedGroups.has(key)) toggleGroup(key);
      setSidebarCollapsed(false);
    },
    [closedGroups, shellMode, toggleGroup],
  );

  const openWip = useCallback((request: WipRequest) => {
    // Close the drawer first so only one modal owns focus and Escape.
    setMenuOpen(false);
    setWip(request);
  }, []);

  const openContextSelector = useCallback(() => {
    setMenuOpen(false);
    setContextSelectorOpen(true);
  }, []);

  // Phones hide the header search, so the More drawer carries the entry.
  // Close the drawer first so only one modal owns focus and Escape.
  const openSearchFromMore = useCallback(() => {
    setMenuOpen(false);
    setSearchOpen(true);
  }, []);

  const navigationProps = {
    sections,
    pathname: location,
    closedGroups,
    onToggleGroup: toggleGroup,
    onWip: openWip,
    onContextRequired: openContextSelector,
  };
  const mobileNavigationItems = selectMobileNavigationItems(sections);

  const shellContext = useMemo(() => ({ openSearch: () => setSearchOpen(true) }), []);

  return (
    <ShellContext.Provider value={shellContext}>
      <div
        className="app-shell"
        data-hydrated={hydrated || undefined}
        data-sidebar={collapsed ? 'collapsed' : 'expanded'}
        data-shell-mode={shellMode}
      >
        <nav className="shell-skip-navigation" aria-label={t('Skip navigation')}>
          <a className="skip-link" href="#main-content">
            {t('Skip to main content')}
          </a>
        </nav>

        <aside className="shell-sidebar" aria-label={t('Sidebar')}>
          <SidebarTooltip key={rail ? 'rail' : 'expanded'} enabled={rail} />
          <BrandLink href={todayHref} />
          <div className="shell-sidebar-nav-region">
            <nav className="shell-nav" aria-label={t('Primary navigation')}>
              {openTasks ? (
                <OpenTasks
                  tasks={openTasks}
                  open={tasksOpen}
                  onToggle={() => setTasksOpen((current) => !current)}
                  onWip={openWip}
                  collapsed={rail}
                />
              ) : null}
              <NavigationTree {...navigationProps} rail={rail} onExpandRail={expandRailGroup} />
            </nav>
          </div>
          <div className="shell-sidebar-footer">
            <div className="shell-sidebar-controls">
              {shellMode === 'desktop' ? (
                <IconButton
                  icon="panel-left"
                  size="sm"
                  className="shell-collapse-button"
                  label={t(collapsed ? 'Expand sidebar' : 'Collapse sidebar')}
                  onClick={() => setSidebarCollapsed(!collapsed)}
                />
              ) : shellMode === 'tablet' ? (
                <button
                  ref={tabletMenuButtonRef}
                  type="button"
                  className="icon-button icon-button-sm shell-collapse-button"
                  aria-label={t('Expand menu')}
                  title={t('Expand menu')}
                  aria-haspopup="dialog"
                  aria-expanded={menuOpen}
                  onClick={() => {
                    setDrawerClosedGroups(new Set());
                    setMenuOpen(true);
                  }}
                >
                  <Icon name="panel-left" size="sm" />
                </button>
              ) : null}
            </div>
          </div>
        </aside>

        <div className="shell-body">
          <div className="shell-main">
            <div
              ref={headerRef}
              className="shell-header"
              data-hidden={headerHidden || undefined}
              role="region"
              aria-label={t('Page header and work context')}
            >
              {resolvedPageTitle ? (
                <div className="shell-page-heading">
                  <div className="shell-page-titlerow">
                    <span className="shell-back-slot">
                      <ShellBackHost />
                    </span>
                    <h1 id="page-title">{t(resolvedPageTitle)}</h1>
                  </div>
                  {pageSubtitle ? <p className="shell-page-subtitle">{pageSubtitle}</p> : null}
                  {contextLabel ? (
                    <p className="shell-station-line" aria-hidden="true">
                      {contextLabel.station}
                    </p>
                  ) : null}
                </div>
              ) : null}
              <div className="shell-header-controls">
                {contextSelectorMode === 'static' ? (
                  <StaticContextLabel context={context} />
                ) : (
                  <ContextSelector
                    fallback={context}
                    open={contextSelectorOpen}
                    onOpen={() => setContextSelectorOpen(true)}
                    onClose={() => setContextSelectorOpen(false)}
                    onLabelChange={setContextLabel}
                  />
                )}
                {searchPlacement !== 'none' ? <GlobalSearchButton compact /> : null}
                <LanguageToggle />
                <NotificationsBell scope={workContext} />
                <AccountMenu
                  userName={userName}
                  role={role}
                  placement="desktop"
                  settingsHref={settingsHref}
                  authProvider={authProvider}
                  localAuth={localAuth}
                />
              </div>
            </div>
            <main
              className="shell-sheet"
              id="main-content"
              aria-labelledby={resolvedPageTitle ? 'page-title' : undefined}
              tabIndex={-1}
            >
              {breadcrumbs.length > 0 || attention ? (
                <div className="shell-sheet-header">
                  {breadcrumbs.length > 0 ? <Breadcrumbs items={breadcrumbs} /> : <span />}
                  {attention ? (
                    <AttentionTrigger
                      count={attention.items.length}
                      onOpen={() => setAttentionOpen(true)}
                    />
                  ) : null}
                </div>
              ) : null}
              <SignInReminder station={contextLabel?.station} onChange={openContextSelector} />
              {children}
            </main>
          </div>
        </div>

        <MobileBottomNavigation
          items={mobileNavigationItems}
          pathname={location}
          moreRef={moreButtonRef}
          moreOpen={menuOpen}
          onMore={() => {
            setDrawerClosedGroups(new Set());
            setMenuOpen(true);
          }}
        />

        <Modal
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          title={t(shellMode === 'tablet' ? 'Navigation' : 'More')}
          className="modal-more"
          returnFocus={() =>
            shellMode === 'tablet' ? tabletMenuButtonRef.current : moreButtonRef.current
          }
        >
          <button
            type="button"
            className="shell-more-search"
            aria-haspopup="dialog"
            aria-keyshortcuts="Meta+K Control+K"
            onClick={openSearchFromMore}
          >
            <Icon name="search" size="md" />
            <span>{t('Search pages')}</span>
          </button>
          {contextLabel ? (
            <button
              type="button"
              className="shell-more-context"
              aria-haspopup="dialog"
              onClick={openContextSelector}
            >
              <span className="shell-more-context-text">
                <span className="shell-more-context-label">{t('Working at')}</span>
                <span className="shell-more-context-value">{t(contextLabel.station)}</span>
                <span className="shell-more-context-meta">
                  {contextLabel.parts
                    .filter((part) => part !== contextLabel.station)
                    .map((part) => t(part))
                    .join(' · ')}
                </span>
              </span>
              <span className="shell-more-context-action">{t('Switch')}</span>
            </button>
          ) : null}
          <nav className="shell-nav shell-nav-drawer" aria-label={t('Primary navigation')}>
            <NavigationTree
              {...navigationProps}
              closedGroups={drawerClosedGroups}
              onToggleGroup={toggleDrawerGroup}
              rail={false}
              onNavigate={() => setMenuOpen(false)}
            />
          </nav>
        </Modal>

        {attention ? (
          <Modal
            open={attentionOpen}
            onClose={() => setAttentionOpen(false)}
            title={t('Needs attention')}
            description={t('Most urgent first. Items clear when the underlying work is done.')}
          >
            <NeedsAttention
              items={attention.items}
              viewAll={attention.viewAll}
              title={t('Open items')}
              headingLevel={3}
            />
          </Modal>
        ) : null}

        <SearchPalette
          open={searchOpen}
          scope={workContext}
          onClose={() => setSearchOpen(false)}
          items={sections.flatMap((section) => section.items)}
          onWip={openWip}
          returnFocus={() => moreButtonRef.current}
        />

        <WorkInProgressDialog
          open={wip !== null}
          onClose={() => setWip(null)}
          feature={wip?.feature ?? ''}
          message={wip?.message}
          returnFocus={wip?.returnFocus ?? (() => moreButtonRef.current)}
        />
      </div>
    </ShellContext.Provider>
  );
}

const NAV_HIDE_AFTER = 40; // px of steady downward travel before the bar leaves
const NAV_SHOW_AFTER = 20; // px of steady upward travel before it returns
const NAV_MIN_DWELL = 400; // ms between changes, so it never flutters

/**
 * True while the bar should be tucked away. It follows deliberate scrolling,
 * not jitter: travel is counted in one direction and resets when the direction
 * flips, so a small flick or an elastic bounce changes nothing. Reaching the top
 * of the page or moving keyboard focus into the bar brings it back; reaching
 * the bottom leaves it alone.
 */
function useHideOnScroll(navRef: RefObject<HTMLElement | null>) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    let travel = 0;
    let changedAt = 0;
    let frame = 0;
    const set = (next: boolean, force = false) => {
      const now = performance.now();
      if (!force && now - changedAt < NAV_MIN_DWELL) return;
      changedAt = now;
      travel = 0;
      setHidden(next);
    };
    const update = () => {
      frame = 0;
      const y = window.scrollY;
      const delta = y - last;
      last = y;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (y <= 8) {
        set(false, true);
        return;
      }
      // At the very end the bar stays as it is; it returns on the way back up.
      if (y >= max - 8) {
        travel = 0;
        return;
      }
      if (max < 96) return;
      travel = Math.sign(delta) === Math.sign(travel) ? travel + delta : delta;
      if (travel >= NAV_HIDE_AFTER) set(true);
      else if (travel <= -NAV_SHOW_AFTER) set(false);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    const reveal = () => set(false, true);
    const nav = navRef.current;
    window.addEventListener('scroll', onScroll, { passive: true });
    nav?.addEventListener('focusin', reveal);
    return () => {
      window.removeEventListener('scroll', onScroll);
      nav?.removeEventListener('focusin', reveal);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [navRef]);
  return hidden;
}

function MobileBottomNavigation({
  items,
  pathname,
  moreRef,
  moreOpen,
  onMore,
}: {
  items: readonly MobileNavigationItem[];
  pathname: string | null;
  moreRef: RefObject<HTMLButtonElement | null>;
  moreOpen: boolean;
  onMore: () => void;
}) {
  const t = useT();
  const navRef = useRef<HTMLElement>(null);
  const hidden = useHideOnScroll(navRef);
  // Pages without a tab of their own (Suppliers, Reports, Settings…) live
  // behind More, so More carries the current-page marker for them.
  const moreIsCurrent = !items.some((item) => isNavigationItemActive(item, pathname));
  return (
    <nav
      ref={navRef}
      className="shell-mobile-nav"
      aria-label={t('Mobile navigation')}
      data-hidden={hidden || undefined}
    >
      <ul className="shell-mobile-nav-list">
        {items.map((item) => {
          const active = isNavigationItemActive(item, pathname);
          return (
            <li key={item.key}>
              <Link
                className="shell-mobile-nav-link"
                href={item.href}
                aria-current={active ? 'page' : undefined}
              >
                <Icon name={item.icon} />
                <span>{t(item.mobileLabel)}</span>
              </Link>
            </li>
          );
        })}
        <li>
          <button
            ref={moreRef}
            type="button"
            className="shell-mobile-nav-link shell-mobile-nav-more"
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            data-current-section={moreIsCurrent || undefined}
            onClick={onMore}
          >
            <Icon name="more" />
            <span>{t('More')}</span>
            {moreIsCurrent ? (
              <span className="visually-hidden">{t(', current page is in this menu')}</span>
            ) : null}
          </button>
        </li>
      </ul>
    </nav>
  );
}

/* Navigation ---------------------------------------------------------------- */

type NavigationTreeProps = {
  sections: readonly ResolvedNavigationSection[];
  pathname: string | null;
  closedGroups: ReadonlySet<string>;
  rail: boolean;
  onToggleGroup: (key: string) => void;
  onWip: (request: WipRequest) => void;
  onContextRequired: () => void;
  onExpandRail?: (key: string) => void;
  onNavigate?: () => void;
};

function NavigationTree(props: NavigationTreeProps) {
  const main = props.sections.filter((section) => section.placement !== 'end');
  const end = props.sections.filter((section) => section.placement === 'end');
  return (
    <>
      <ul className="nav-sections">
        {main.map((section) => (
          <NavigationSectionEntry key={section.key} section={section} {...props} />
        ))}
      </ul>
      {end.length > 0 ? (
        <ul className="nav-sections nav-sections-end">
          {end.map((section) => (
            <NavigationSectionEntry key={section.key} section={section} {...props} />
          ))}
        </ul>
      ) : null}
    </>
  );
}

function NavigationSectionEntry({
  section,
  pathname,
  closedGroups,
  rail,
  onToggleGroup,
  onWip,
  onContextRequired,
  onExpandRail,
  onNavigate,
}: NavigationTreeProps & { section: ResolvedNavigationSection }) {
  const t = useT();
  const listId = `nav-group-${useId().replace(/:/g, '')}`;

  if (isSingleDestinationSection(section)) {
    return (
      <li>
        <NavigationEntry
          item={section.items[0]!}
          pathname={pathname}
          onWip={onWip}
          onContextRequired={onContextRequired}
          onNavigate={onNavigate}
          withIcon
          tooltip={rail ? t(section.items[0]!.label) : undefined}
        />
      </li>
    );
  }

  const open = !rail && !closedGroups.has(section.key);
  const containsCurrent = section.items.some((item) => isNavigationItemActive(item, pathname));

  return (
    <li className="nav-group">
      <button
        type="button"
        className="nav-row nav-group-toggle"
        aria-expanded={open}
        aria-controls={listId}
        data-contains-current={containsCurrent || undefined}
        title={rail ? t(section.label) : undefined}
        onClick={() => (rail ? onExpandRail?.(section.key) : onToggleGroup(section.key))}
      >
        <Icon name={section.icon} className="nav-icon" />
        <span className="nav-label">{t(section.label)}</span>
        {containsCurrent && !open ? (
          <span className="visually-hidden">{t(', contains the current page')}</span>
        ) : null}
        <Icon name="chevron-down" className="nav-chevron" />
      </button>
      <ul className="nav-group-items" id={listId} hidden={!open}>
        {section.items.map((item) => (
          <li key={item.key}>
            <NavigationEntry
              item={item}
              pathname={pathname}
              tabIndex={open ? undefined : -1}
              onWip={onWip}
              onContextRequired={onContextRequired}
              onNavigate={onNavigate}
            />
          </li>
        ))}
      </ul>
    </li>
  );
}

function NavigationEntry({
  item,
  pathname,
  onWip,
  onContextRequired,
  onNavigate,
  withIcon = false,
  tabIndex,
  tooltip,
}: {
  item: ResolvedNavigationItem;
  pathname: string | null;
  onWip: (request: WipRequest) => void;
  onContextRequired: () => void;
  onNavigate?: () => void;
  withIcon?: boolean;
  tabIndex?: number;
  /** Native hint for icon-only rail entries; the accessible name is unchanged. */
  tooltip?: string;
}) {
  const t = useT();
  const icon = withIcon ? <Icon name={item.icon} className="nav-icon" /> : null;

  if (item.state === 'link') {
    const active = isNavigationItemActive(item, pathname);
    return (
      <Link
        className="nav-row nav-link"
        href={item.href}
        aria-current={active ? 'page' : undefined}
        tabIndex={tabIndex}
        title={tooltip}
        onClick={onNavigate}
      >
        {icon}
        <span className="nav-label">{t(item.label)}</span>
      </Link>
    );
  }

  if (item.state === 'wip') {
    if (item.reason === 'station') {
      return (
        <button
          type="button"
          className="nav-row nav-link"
          aria-haspopup="dialog"
          tabIndex={tabIndex}
          title={tooltip}
          onClick={onContextRequired}
        >
          {icon}
          <span className="nav-label">{t(item.label)}</span>
        </button>
      );
    }
    return (
      <button
        type="button"
        className="nav-row nav-link"
        aria-haspopup="dialog"
        tabIndex={tabIndex}
        title={tooltip}
        onClick={() => onWip({ feature: item.feature, message: item.message })}
      >
        {icon}
        <span className="nav-label">{t(item.label)}</span>
        {item.reason === 'planned' ? <WipBadge>{t('Coming soon')}</WipBadge> : null}
      </button>
    );
  }

  return (
    <span className="nav-row nav-row-restricted" title={tooltip}>
      {icon}
      <span className="nav-label">
        {t(item.label)}
        <span className="visually-hidden">{t(' (no access)')}</span>
      </span>
      <Icon name="lock" className="nav-trailing-icon" />
    </span>
  );
}

function OpenTasks({
  tasks,
  open,
  onToggle,
  onWip,
  collapsed,
}: {
  tasks: readonly ShellTask[];
  open: boolean;
  onToggle: () => void;
  onWip: (request: WipRequest) => void;
  collapsed: boolean;
}) {
  const t = useT();
  if (collapsed) return null;
  return (
    <div className="shell-tasks">
      <button
        type="button"
        className="shell-group-toggle shell-tasks-toggle"
        aria-expanded={open}
        aria-controls="shell-open-tasks"
        onClick={onToggle}
      >
        <span>{t('My open tasks')}</span>
        <span className="shell-count numeric">{tasks.length}</span>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} />
      </button>
      <ul id="shell-open-tasks" className="shell-task-list" hidden={!open}>
        {tasks.length === 0 ? (
          <li className="shell-task-empty">{t('Nothing assigned to you')}</li>
        ) : (
          tasks.map((task) => (
            <li key={task.id}>
              {task.href ? (
                <Link className="shell-task" href={task.href}>
                  <TaskText task={task} />
                </Link>
              ) : (
                <button
                  type="button"
                  className="shell-task"
                  aria-haspopup="dialog"
                  onClick={() => onWip({ feature: task.title })}
                >
                  <TaskText task={task} />
                </button>
              )}
            </li>
          ))
        )}
      </ul>
    </div>
  );
}

function TaskText({ task }: { task: ShellTask }) {
  return (
    <>
      <span className="shell-task-title">{task.title}</span>
      <span className="shell-task-meta">{task.meta}</span>
    </>
  );
}

function findHref(sections: readonly ResolvedNavigationSection[], key: string) {
  for (const section of sections) {
    for (const item of section.items) {
      if (item.key === key && item.state === 'link') return item.href;
    }
  }
  return undefined;
}

/* Shell parts --------------------------------------------------------------- */

function BrandLink({ href }: { href: string }) {
  const t = useT();
  return (
    <Link className="shell-brand" href={href}>
      <BrandMark />
      <span className="shell-brand-text">
        <span className="brand-name">Shanda Fuel</span>
      </span>
      <span className="visually-hidden">{t(', go to Today')}</span>
    </Link>
  );
}

function StaticContextLabel({ context }: { context?: ShellContext }) {
  const t = useT();
  if (!context) return null;
  return (
    <p className="shell-context" role="group" aria-label={t('Work context')}>
      <span className="shell-context-part">{context.organisation}</span>
      <span className="shell-context-part">{context.station}</span>
      <span className="shell-context-part">{context.businessDate}</span>
    </p>
  );
}

function AccountMenu({
  userName,
  role,
  placement,
  settingsHref,
  authProvider,
  localAuth,
}: {
  userName?: string;
  role?: string;
  placement: 'desktop' | 'mobile';
  /** Present only when the server projection lets this person open Settings. */
  settingsHref?: string;
  authProvider?: AccountAuthProvider;
  localAuth?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const displayName = displayableIdentity(userName);
  const displayRole = displayName ? displayableRole(role) : undefined;
  const label = displayName
    ? t('Account: {name}', { name: `${displayName}${displayRole ? ` ${displayRole}` : ''}` })
    : t('Account');

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!panelRef.current?.parentElement?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        window.requestAnimationFrame(() => triggerRef.current?.focus());
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.requestAnimationFrame(() => panelRef.current?.focus());
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className={`shell-account-menu shell-account-menu-${placement}`}>
      <button
        ref={triggerRef}
        type="button"
        className="shell-account-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title={label}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="shell-avatar" aria-hidden="true">
          {displayName ? initials(displayName) : <Icon name="users" />}
        </span>
        <span className="shell-account-text shell-account-trigger-text">
          <span className="shell-account-name">{displayName ?? t('Account')}</span>
          {displayRole ? <span className="shell-account-role">{displayRole}</span> : null}
        </span>
        <Icon name="chevron-down" className="shell-account-chevron" />
      </button>
      {open ? (
        // A non-modal dialog, like the shell's other popovers (station, search, needs
        // attention). It mixes identity, a theme radio group and actions, which an ARIA
        // `menu` may not contain, and it promises arrow-key navigation the panel does not
        // implement. Focus moves in on open, Escape closes and returns focus to the trigger.
        <div
          ref={panelRef}
          id={panelId}
          className="account-menu-panel"
          role="dialog"
          aria-label={t('Account menu')}
          tabIndex={-1}
        >
          <div className="account-menu-identity">
            <span className="shell-avatar account-menu-avatar" aria-hidden="true">
              {displayName ? initials(displayName) : <Icon name="users" />}
            </span>
            <span className="account-menu-identity-text">
              <strong>{displayName ?? t('Your account')}</strong>
              {displayRole ? <span>{displayRole}</span> : null}
            </span>
          </div>
          <div role="group" aria-label={t('Theme')} className="account-menu-theme">
            <span className="account-menu-label">{t('Theme')}</span>
            <ThemeControl />
          </div>
          {settingsHref || authProvider || localAuth ? (
            <div className="account-menu-actions">
              {settingsHref ? (
                <Link
                  href={settingsHref}
                  className="account-menu-item"
                  onClick={() => setOpen(false)}
                >
                  {t('Account settings')}
                </Link>
              ) : null}
              {authProvider || localAuth ? (
                <AccountSignOutItem provider={authProvider} localAuth={localAuth} />
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function displayableIdentity(value?: string) {
  const candidate = value?.trim();
  if (
    !candidate ||
    /^(?:current user|cu|demo(?: owner| user)?|finance operator)$/i.test(candidate)
  ) {
    return undefined;
  }
  return candidate;
}

function displayableRole(value?: string) {
  const candidate = value?.trim();
  if (!candidate || /^(?:current user|cu)$/i.test(candidate)) return undefined;
  return candidate;
}

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join('') || '?'
  );
}

function AttentionTrigger({ count, onOpen }: { count: number; onOpen: () => void }) {
  const t = useT();
  return (
    <button type="button" className="shell-attention" aria-haspopup="dialog" onClick={onOpen}>
      <Icon name="bell" />
      <span className="shell-attention-label">{t('Needs attention')}</span>
      {count > 0 ? (
        <span className="shell-attention-count">
          {count}
          <span className="visually-hidden">{t(count === 1 ? ' item' : ' items')}</span>
        </span>
      ) : (
        <span className="visually-hidden">{t(', nothing open')}</span>
      )}
    </button>
  );
}

/** Opens the global page search without exposing records or private data. */
export function GlobalSearchButton({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const shell = useContext(ShellContext);
  const shortcut = useSyncExternalStore(subscribeToNothing, readKeyboardShortcut, () => '⌘K');
  return (
    <button
      type="button"
      className={`global-search ${compact ? 'global-search-compact' : ''}`.trim()}
      title={t('Search pages ({shortcut})', { shortcut })}
      aria-haspopup="dialog"
      aria-keyshortcuts="Meta+K Control+K"
      onClick={() => shell?.openSearch()}
    >
      <span className="visually-hidden">{t('Search pages')}</span>
      <span>{t('Search pages')}</span>
      <kbd aria-hidden="true">{shortcut}</kbd>
      <Icon name="search" size="md" />
    </button>
  );
}

export function Breadcrumbs({ items }: { items: readonly ShellBreadcrumb[] }) {
  const t = useT();
  return (
    <nav className="breadcrumbs" aria-label={t('Breadcrumb')}>
      <ol>
        {items.map((item, index) => (
          <li key={`${item.label}-${index}`}>
            {item.href && index < items.length - 1 ? (
              <Link href={item.href}>{t(item.label)}</Link>
            ) : (
              <span aria-current={index === items.length - 1 ? 'page' : undefined}>
                {t(item.label)}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

type RecordGroup = 'customers' | 'suppliers';
type RecordEntry = { group: RecordGroup; hit: SearchHit };

function SearchPalette({
  open,
  scope,
  onClose,
  items,
  onWip,
  returnFocus,
}: {
  open: boolean;
  /** The company the person is working in; records are only searched inside it. */
  scope: { tenantId?: string; legalEntityId?: string; stationId?: string };
  onClose: () => void;
  items: readonly ResolvedNavigationItem[];
  onWip: (request: WipRequest) => void;
  /** Used when the control that opened search is gone, e.g. the closed More drawer. */
  returnFocus?: () => HTMLElement | null | undefined;
}) {
  const t = useT();
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const results = items.filter(
    (item) =>
      item.state !== 'restricted' &&
      // Either language finds a page, whichever one is on screen.
      [item.searchLabel, t(item.searchLabel)].some((label) =>
        label.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  );

  // Customers and suppliers: searched once at least two letters are typed, after a short pause.
  const [found, setFound] = useState<SearchResults>(NO_SEARCH_RESULTS);
  const term = searchTerm(query);
  const { tenantId, legalEntityId, stationId } = scope;
  useEffect(() => {
    if (!open || !term || !tenantId) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const params = new URLSearchParams({ tenantId, q: term });
      if (legalEntityId) params.set('legalEntityId', legalEntityId);
      try {
        const response = await fetch(`/api/search?${params}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        setFound(response.ok ? ((await response.json()) as SearchResults) : NO_SEARCH_RESULTS);
      } catch {
        if (!controller.signal.aborted) setFound(NO_SEARCH_RESULTS);
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, term, tenantId, legalEntityId]);
  const shownRecords: SearchResults = term ? found : NO_SEARCH_RESULTS;
  const records: RecordEntry[] = [
    ...shownRecords.customers.map((hit) => ({ group: 'customers' as const, hit })),
    ...shownRecords.suppliers.map((hit) => ({ group: 'suppliers' as const, hit })),
  ];
  const total = results.length + records.length;
  const safeIndex = Math.min(activeIndex, Math.max(total - 1, 0));

  const close = () => {
    setQuery('');
    setActiveIndex(0);
    setFound(NO_SEARCH_RESULTS);
    onClose();
  };

  const recordHref = (entry: RecordEntry) => {
    const base = entry.group === 'customers' ? '/customers' : '/suppliers';
    const params = new URLSearchParams();
    if (tenantId) params.set('tenantId', tenantId);
    if (legalEntityId) params.set('legalEntityId', legalEntityId);
    if (stationId) params.set('stationId', stationId);
    return `${base}/${encodeURIComponent(entry.hit.id)}?${params}`;
  };

  const chooseAt = (index: number) => {
    const page = results[index];
    if (page) return choose(page);
    const entry = records[index - results.length];
    if (entry) {
      close();
      router.push(recordHref(entry));
    }
  };

  const choose = (item: ResolvedNavigationItem) => {
    close();
    if (item.state === 'link') router.push(item.href);
    else if (item.state === 'wip') onWip({ feature: item.feature, message: item.message });
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={t('Search')}
      description={t('Go to any page you have access to.')}
      size="md"
      className="modal-command-palette"
      initialFocusRef={inputRef}
      returnFocus={returnFocus}
    >
      <div className="search-palette">
        <input
          ref={inputRef}
          className="search-palette-input"
          type="search"
          role="combobox"
          aria-label={t('Search pages')}
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={total > 0 ? `${listId}-${safeIndex}` : undefined}
          aria-autocomplete="list"
          placeholder={t('Search pages…')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActiveIndex((index) => Math.min(index + 1, total - 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActiveIndex((index) => Math.max(index - 1, 0));
            } else if (event.key === 'Enter' && total > 0) {
              event.preventDefault();
              chooseAt(safeIndex);
            }
          }}
        />
        {results.length > 0 ? (
          <p className="search-palette-heading" id={`${listId}-pages`}>
            {t('Pages')}
          </p>
        ) : null}
        <ul id={listId} role="listbox" aria-label={t('Results')} className="search-palette-results">
          {results.map((item, index) => (
            <li
              key={item.key}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === safeIndex}
              className="search-palette-option"
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => choose(item)}
            >
              <Icon name={item.icon} size="md" />
              <span>{t(item.searchLabel)}</span>
              {item.state === 'wip' ? (
                <span className="search-palette-meta">{t('Coming soon')}</span>
              ) : null}
            </li>
          ))}
        </ul>
        {(['customers', 'suppliers'] as const).map((group) => {
          const entries = records.filter((entry) => entry.group === group);
          if (entries.length === 0) return null;
          const heading = group === 'customers' ? 'Customers' : 'Suppliers';
          return (
            <div key={group} className="search-palette-group">
              <p className="search-palette-heading" id={`${listId}-${group}`}>
                {t(heading)}
              </p>
              <ul
                role="listbox"
                aria-labelledby={`${listId}-${group}`}
                className="search-palette-results"
              >
                {entries.map((entry) => {
                  const index = results.length + records.indexOf(entry);
                  return (
                    <li
                      key={entry.hit.id}
                      id={`${listId}-${index}`}
                      role="option"
                      aria-selected={index === safeIndex}
                      className="search-palette-option"
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => chooseAt(index)}
                    >
                      <Icon name={group === 'customers' ? 'users' : 'tag'} size="md" />
                      <span>{entry.hit.name}</span>
                      <span className="search-palette-meta">{entry.hit.code}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
        {total === 0 ? (
          <p className="search-palette-empty" role="status">
            {t('No results for “{query}”.', { query })}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

function subscribeToNothing() {
  return () => {};
}

function readKeyboardShortcut() {
  if (typeof navigator === 'undefined') return '⌘K';
  return /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent) ? '⌘K' : 'Ctrl K';
}

function useShellMode(): 'mobile' | 'tablet' | 'desktop' {
  return useSyncExternalStore(subscribeToViewport, readShellMode, () => 'desktop');
}

function subscribeToViewport(onChange: () => void) {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

function readShellMode(): 'mobile' | 'tablet' | 'desktop' {
  if (typeof window === 'undefined') return 'desktop';
  if (window.innerWidth < 768) return 'mobile';
  if (window.innerWidth < 1200) return 'tablet';
  return 'desktop';
}
