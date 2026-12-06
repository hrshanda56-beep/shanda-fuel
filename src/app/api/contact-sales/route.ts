import { NextResponse } from 'next/server';

import { submitSalesEnquiry } from '@/modules/sales';
import { emailSalesEnquiryToOperator } from '@/modules/sales/send-notice';
import { apiErrorResponse, withRequestObservability } from '@/platform/observability';
import { AUTH_RATE_LIMIT, withPersistentRateLimit } from '@/platform/security';

export const runtime = 'nodejs';

/** Public "Talk to sales" form: no account needed, rate limited, and stored by a checked function. */
export const POST = withRequestObservability(
  withPersistentRateLimit(async (request: Request): Promise<Response> => {
    try {
      const result = await submitSalesEnquiry(await request.json(), {
        notify: emailSalesEnquiryToOperator,
      });
      return NextResponse.json(result, { status: 201, headers: { 'cache-control': 'no-store' } });
    } catch (error) {
      return apiErrorResponse(request, error, {
        includeDetails: false,
        headers: { 'cache-control': 'no-store' },
      });
    }
  }, AUTH_RATE_LIMIT),
);
