import { NextResponse } from 'next/server';

import { requireAuthenticatedActor } from '@/modules/identity';
import { changeOwnPlan } from '@/modules/plans/change';
import { emailPlanChangeToOperator } from '@/modules/plans/send-notice';
import { AppError } from '@/platform/errors';
import { apiErrorResponse, withRequestObservability } from '@/platform/observability';
import { WRITE_RATE_LIMIT, withPersistentRateLimit } from '@/platform/security';

export const runtime = 'nodejs';

/** An owner switches their organisation's plan (DEC-065). */
export const POST = withRequestObservability(
  withPersistentRateLimit(async (request: Request): Promise<Response> => {
    try {
      await requireAuthenticatedActor(request);
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        throw new AppError(
          'VALIDATION_FAILED',
          'The request could not be read. Reload and try again.',
        );
      }
      const result = await changeOwnPlan(request, body, { notify: emailPlanChangeToOperator });
      return NextResponse.json(result, { status: 200, headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return apiErrorResponse(request, error, {
        includeDetails: true,
        headers: { 'Cache-Control': 'no-store' },
      });
    }
  }, WRITE_RATE_LIMIT),
);
