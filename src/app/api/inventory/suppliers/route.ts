import { NextResponse } from 'next/server';
import { requireAuthenticatedActor } from '../../../../modules/identity';
import { queryDeliverySuppliers, queryDeliveryTrucks } from '../../../../modules/inventory';
import { apiErrorResponse, withRequestObservability } from '../../../../platform/observability';

export const GET = withRequestObservability(async (request: Request): Promise<Response> => {
  try {
    await requireAuthenticatedActor(request);
    const url = new URL(request.url);
    const scope = {
      request,
      tenantId: url.searchParams.get('tenantId') ?? '',
      stationId: url.searchParams.get('stationId') ?? '',
    };
    const data = await queryDeliverySuppliers(scope);
    const { trucks, mayRecordCustomerLoad } = await queryDeliveryTrucks(scope);
    return NextResponse.json(
      { data, trucks, mayRecordCustomerLoad },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return apiErrorResponse(request, error, { includeDetails: true });
  }
});
