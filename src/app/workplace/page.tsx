import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import type { HomeRoute } from '@/design-system/navigation';
import { homeRouteForContext, requestFromHeaders } from '@/design-system/navigation-server';
import type { ContextResolution } from '@/modules/context/contracts';
import { resolveAvailableContext } from '@/modules/context/resolution';
import { contextRoutePolicy, readContextRoute } from '@/modules/context/routes';
import { readPersistedContext, resolveCurrentContext } from '@/modules/context/server';
import { validateRequestedContext } from '@/modules/context/server';
import { AppError } from '@/platform/errors';

import { planWorkplaceEntry } from '@/design-system/entry/entry-logic';
import { EntryShell } from '@/design-system/entry/entry-shell';
import { NoWorkplace, WorkplacePicker } from '@/design-system/entry/workplace-views';

export const metadata: Metadata = { title: 'Choose a station' };
export const dynamic = 'force-dynamic';

/**
 * Post-sign-in routing. The station list is the already-authorised context
 * tree; nothing is hard-coded and nothing from the browser is trusted.
 */
export default async function WorkplacePage() {
  const request = requestFromHeaders(await headers());
  if (!request) redirect('/login');

  let plan;
  let resolution;
  try {
    resolution = await resolveCurrentContext(request);
    const remembered = readPersistedContext(request).selection;
    let rememberedOrganisationId: string | undefined;
    let rememberedStationId: string | undefined;
    if (remembered) {
      try {
        const validatedRemembered = await validateRequestedContext(request, remembered, {
          pathname: '/',
        });
        rememberedOrganisationId = validatedRemembered.organisationId;
        rememberedStationId = validatedRemembered.stationId;
      } catch {
        rememberedOrganisationId = undefined;
      }
    }
    plan = planWorkplaceEntry(resolution.available, rememberedOrganisationId, rememberedStationId);
  } catch (error) {
    if (error instanceof AppError && error.code === 'UNAUTHENTICATED') redirect('/login');
    throw error;
  }

  if (plan.kind === 'continue') {
    const query = new URLSearchParams({ welcome: '1' });
    if (plan.station) {
      query.set('organisationId', plan.station.organisationId);
      query.set('legalEntityId', plan.station.legalEntityId);
      query.set('stationId', plan.station.stationId);
    }
    // Straight to this person's own home page (My Shift, Finance or Today). Going to Today first
    // showed its loading screen and then redirected, which looked like the wrong page opening.
    const home = await homeRouteForContinue(request, resolution, query);
    redirect(`${home}?${query}`);
  }

  return (
    <EntryShell>
      {plan.kind === 'none' ? (
        <NoWorkplace />
      ) : (
        <WorkplacePicker
          options={plan.options}
          allStationsOptions={plan.allStationsOptions}
          defaultAllStationsOrganisationId={plan.defaultAllStationsOrganisationId}
          defaultStationId={plan.defaultStationId}
        />
      )}
    </EntryShell>
  );
}

/** The home page for the station sign-in continues to; Today when it cannot be decided. */
async function homeRouteForContinue(
  request: Request,
  resolution: ContextResolution,
  query: URLSearchParams,
): Promise<HomeRoute> {
  try {
    const chosen = resolveAvailableContext(
      resolution.available,
      readContextRoute('/', query),
      contextRoutePolicy('/'),
      readPersistedContext(request),
    );
    return await homeRouteForContext(request, chosen.current);
  } catch {
    return '/';
  }
}
