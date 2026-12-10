import 'server-only';
import { WorkContextProvider } from '../modules/context/client-context';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';

import { AppShell, type AppShellProps } from './app-shell';
import { homeRouteFor } from './navigation';
import { emptyNavigationProjection } from './navigation-projection';
import { getServerShellAccess, type ServerShellAccess } from './navigation-server';

import { EntryShell } from './entry/entry-shell';
import { NoWorkplace } from './entry/workplace-views';
import { isLocalDevBypassEnabled } from '@/platform/auth/dev-bypass';

export type AuthorizedAppShellProps = Omit<AppShellProps, 'navigationProjection'> & {
  children: ReactNode;
  /** Set only by the attendant workspace itself, the one page they may use. */
  attendantHome?: boolean;
  /** Reuse access already verified by the parent server page in the same request. */
  shellAccess?: ServerShellAccess;
};

/**
 * Server boundary for the shell. The client shell receives only a projection
 * derived from the current authenticated actor and validated scope; it never
 * evaluates raw permissions. Unauthenticated or invalid context renders a
 * deliberately empty projection rather than an all-visible fallback.
 */
export async function AuthorizedAppShell({
  attendantHome = false,
  shellAccess: providedShellAccess,
  ...props
}: AuthorizedAppShellProps) {
  const access = providedShellAccess ?? (await getServerShellAccess(await headers()));
  // Resolve before producing any product UI: no dashboard flash, no client spinner.
  if (access.status === 'signed-out') redirect('/login');
  if (access.status === 'no-workplace') {
    return (
      <EntryShell>
        <NoWorkplace />
      </EntryShell>
    );
  }
  // Someone whose permissions are only shift and meter work never gets a
  // management page, not even an empty one: send them to their own workspace.
  // Every data route still authorises on its own; this is not the security
  // boundary, it is the honest user experience on top of it.
  if (!attendantHome && homeRouteFor(access.projection) === '/my-shift') {
    // Keep the station this page was opened for, so My Shift does not fall back to another one.
    const query = new URLSearchParams();
    if (access.current) {
      query.set('tenantId', access.current.organisationId);
      if (access.current.legalEntityId) query.set('legalEntityId', access.current.legalEntityId);
      if (access.current.stationId) query.set('stationId', access.current.stationId);
    }
    const search = query.toString();
    redirect(search ? `/my-shift?${search}` : '/my-shift');
  }
  const localAuth = process.env.APP_ENV === 'demo' || isLocalDevBypassEnabled();
  return (
    <WorkContextProvider resolution={access.resolution}>
      <AppShell
        {...props}
        userName={props.userName ?? access.accountName}
        authProvider={localAuth ? undefined : 'CLERK'}
        localAuth={localAuth}
        navigationContext={
          access.current
            ? {
                tenantId: access.current.organisationId,
                legalEntityId: access.current.legalEntityId,
                stationId: access.current.stationId,
                allStations: access.current.allStations,
              }
            : undefined
        }
        navigationProjection={access.projection ?? emptyNavigationProjection}
      />
    </WorkContextProvider>
  );
}
