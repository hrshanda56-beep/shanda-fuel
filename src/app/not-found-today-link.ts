/** Where "Go to Today" goes: the Today page, keeping the company, legal entity and station in use. */
export function todayLinkHref(
  current:
    | {
        organisationId?: string | null;
        legalEntityId?: string | null;
        stationId?: string | null;
        allStations?: boolean;
      }
    | null
    | undefined,
): string {
  if (!current) return '/';
  const query = new URLSearchParams();
  if (current.organisationId) query.set('tenantId', current.organisationId);
  if (current.legalEntityId) query.set('legalEntityId', current.legalEntityId);
  if (current.allStations) query.set('allStations', 'true');
  else if (current.stationId) query.set('stationId', current.stationId);
  const search = query.toString();
  return search ? `/?${search}` : '/';
}
