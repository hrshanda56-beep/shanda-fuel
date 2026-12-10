import { NextResponse } from 'next/server';
import { z } from 'zod';

import { ALL_STATIONS_SCOPE, loadWorkItems } from '../../_overview/work-items';
import { countSuspendedCustomers } from '../../_overview/today-overview-model';
import { resolveCurrentContext } from '../../../modules/context/server';
import { getCustomerAccountsFromRequest } from '../../../modules/customers/queries';
import { apiErrorResponse, withRequestObservability } from '../../../platform/observability';

export const runtime = 'nodejs';
const PAGE_SIZE = 6;

const query = z.object({
  tenantId: z.string().uuid(),
  legalEntityId: z.string().uuid().optional(),
  stationId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
});

/**
 * Everything waiting for this person, for the bell in the header: the same items the Today page
 * lists, read for the work context the shell is showing. Each source authorises on its own, so
 * someone who may not see customers simply gets no customer item.
 */
export const GET = withRequestObservability(async (request: Request) => {
  try {
    const input = query.parse(Object.fromEntries(new URL(request.url).searchParams));
    const resolution = await resolveCurrentContext(request);
    const [work, customers] = await Promise.all([
      loadWorkItems(request, input, resolution.available),
      getCustomerAccountsFromRequest(request, { tenantId: input.tenantId }).catch(() => null),
    ]);
    const items = work.items.map((item) => ({ ...item }));
    const suspended = customers ? countSuspendedCustomers(customers.customers) : 0;
    if (suspended > 0) {
      items.unshift({
        id: 'customers-suspended',
        title: suspended === 1 ? '1 customer is suspended' : `${suspended} customers are suspended`,
        detail: 'They cannot start new account transactions.',
        href: `/customers?${new URLSearchParams({ tenantId: input.tenantId })}`,
        needsAction: true,
        plainTitle:
          suspended === 1 ? '1 customer is suspended' : `${suspended} customers are suspended`,
        // Customers belong to the company, not to one station.
        scope: ALL_STATIONS_SCOPE,
      });
    }

    const start = (input.page - 1) * PAGE_SIZE;
    const pageItems = items.slice(start, start + PAGE_SIZE);
    // Every line says whose it is, so figures for one station are never taken for the company's.
    const visibleItems = pageItems.map(
      ({ needsAction: _needsAction, plainTitle, scope, title: _title, ...row }) => ({
        ...row,
        title: `${plainTitle} · ${scope}`,
      }),
    );
    return NextResponse.json(
      {
        items: visibleItems,
        more: Math.max(0, items.length - start - PAGE_SIZE),
        page: input.page,
        unavailable: work.unavailable,
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (error) {
    return apiErrorResponse(request, error, { includeDetails: false });
  }
});
