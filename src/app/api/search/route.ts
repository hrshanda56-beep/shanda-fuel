import { NextResponse } from 'next/server';
import { z } from 'zod';

import { searchRecordsFromRequest } from '../../../modules/search/queries';
import { apiErrorResponse, withRequestObservability } from '../../../platform/observability';

export const runtime = 'nodejs';

const query = z.object({
  tenantId: z.string().uuid(),
  legalEntityId: z.string().uuid().optional(),
  q: z.string().max(200).default(''),
});

/** Customers and suppliers matching what was typed in the header search. */
export const GET = withRequestObservability(async (request: Request) => {
  try {
    const input = query.parse(Object.fromEntries(new URL(request.url).searchParams));
    const results = await searchRecordsFromRequest(request, {
      tenantId: input.tenantId,
      ...(input.legalEntityId ? { legalEntityId: input.legalEntityId } : {}),
      query: input.q,
    });
    return NextResponse.json(results, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    return apiErrorResponse(request, error, { includeDetails: false });
  }
});
