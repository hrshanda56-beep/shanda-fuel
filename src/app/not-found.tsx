import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';

import { AuthorizedAppShell } from '@/design-system/authorized-app-shell';
import { EmptyState } from '@/design-system/primitives';
import { getServerShellAccess } from '@/design-system/navigation-server';
import { todayLinkHref } from './not-found-today-link';

export const metadata: Metadata = { title: 'Page not found' };

/**
 * The missing-page message, drawn inside the same shell as every other page: the full navigation,
 * the real station switcher, search, notifications and the account. "Go to Today" keeps the
 * company, legal entity and station that were in use.
 */
export default async function NotFound() {
  const access = await getServerShellAccess(await headers());
  return (
    <AuthorizedAppShell pageTitle="Page not found" shellAccess={access}>
      <div className="route-state">
        <EmptyState
          layout="block"
          headingLevel={2}
          icon="info"
          title="Page not found"
          message="The page you asked for does not exist or has moved."
          action={
            <Link
              className="button button-primary"
              href={todayLinkHref(access.status === 'ready' ? access.current : null)}
            >
              Go to Today
            </Link>
          }
        />
      </div>
    </AuthorizedAppShell>
  );
}
