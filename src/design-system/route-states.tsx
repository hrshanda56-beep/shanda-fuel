'use client';

import Link from 'next/link';

import { WorkContextProvider } from '../modules/context/client-context';
import { AppShell } from './app-shell';
import { emptyNavigationProjection } from './navigation-projection';
import { Button, EmptyState, ErrorState, SkeletonBlock } from './primitives';
import { recallBrand } from './brand-memory';
import { LoadingTruck } from './loading-truck';
import { recallShell } from './shell-memory';

/**
 * Whole-page states rendered inside the Product Shell, so navigation stays
 * put while a route loads or fails. Used by the app's `loading`, `error` and
 * `not-found` files. They carry no page context and invent no data.
 *
 * Navigation uses the same projection as the pages; when a real
 * authorization projection is wired, pass it here too.
 */

export function RouteLoading() {
  const skeleton = (
    <div className="route-loading" role="status" aria-live="polite">
      <span className="visually-hidden">Loading page…</span>
      <LoadingTruck brand={recallBrand()} />
      <div className="route-loading-header" aria-hidden="true">
        <SkeletonBlock width="7rem" height="0.75rem" />
        <SkeletonBlock width="min(22rem, 70%)" height="1.75rem" />
        <SkeletonBlock width="min(34rem, 90%)" height="0.875rem" />
      </div>
      <div className="route-loading-grid" aria-hidden="true">
        <SkeletonBlock height="6.5rem" />
        <SkeletonBlock height="6.5rem" />
        <SkeletonBlock height="6.5rem" />
      </div>
      <SkeletonBlock height="16rem" />
    </div>
  );
  // After the first page of a visit the sidebar and header are drawn again around the skeleton,
  // so moving between pages changes only the page area. A first load has nothing to draw yet.
  const shell = recallShell();
  if (!shell) {
    return (
      <main className="route-loading-standalone" id="main-content">
        {skeleton}
      </main>
    );
  }
  const { resolution, ...props } = shell;
  return (
    <WorkContextProvider resolution={resolution}>
      <AppShell {...props}>{skeleton}</AppShell>
    </WorkContextProvider>
  );
}

export function RouteError({ digest, retry }: { digest?: string; retry: () => void }) {
  return (
    <AppShell navigationProjection={emptyNavigationProjection}>
      <div className="route-state">
        <ErrorState
          layout="block"
          headingLevel={1}
          title="This page could not be loaded"
          message="Try again, or go back to Today and reopen the page."
          action={
            <div className="route-state-actions">
              <Button variant="primary" onClick={retry}>
                Try again
              </Button>
              <Link className="button button-secondary" href="/">
                Go to Today
              </Link>
            </div>
          }
        />
        {digest ? (
          <p className="route-state-reference">
            Reference for support: <code>{digest}</code>
          </p>
        ) : null}
      </div>
    </AppShell>
  );
}

export function RouteNotFound() {
  return (
    <AppShell navigationProjection={emptyNavigationProjection} pageTitle="Not found">
      <div className="route-state">
        <EmptyState
          layout="block"
          headingLevel={1}
          icon="info"
          title="Page not found"
          message="This page does not exist or may have moved. Nothing was changed."
          action={
            <Link className="button button-secondary" href="/">
              Go to Today
            </Link>
          }
        />
      </div>
    </AppShell>
  );
}
