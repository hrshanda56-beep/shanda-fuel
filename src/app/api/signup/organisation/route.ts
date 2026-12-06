import { NextResponse } from 'next/server';

import { requestOrganisationSignup } from '@/modules/signup';
import { signupUserIdFromRequest } from '@/modules/signup/identity';
import { devSignupIdentity } from '@/platform/auth/dev-bypass';
import { AppError } from '@/platform/errors';
import { apiErrorResponse, withRequestObservability } from '@/platform/observability';
import { AUTH_RATE_LIMIT, withPersistentRateLimit } from '@/platform/security';

export const runtime = 'nodejs';

/**
 * Creates the signed-in person's own new organisation (DEC-060). The Clerk id comes from the
 * verified session, never from the body, and the email is read back from Clerk.
 */
export const POST = withRequestObservability(
  withPersistentRateLimit(async (request: Request): Promise<Response> => {
    try {
      const userId = signupUserIdFromRequest(request);
      if (!userId) throw new AppError('UNAUTHENTICATED', 'Create your account first');
      // Local dev sign-up only: there is no Clerk account to read an email from.
      const local = devSignupIdentity(request.headers.get('cookie'));
      const result = await requestOrganisationSignup(
        userId,
        await request.json(),
        local ? { loadVerifiedAccount: async () => ({ email: local.email }) } : {},
      );
      return NextResponse.json(result, { status: 201, headers: { 'cache-control': 'no-store' } });
    } catch (error) {
      return apiErrorResponse(request, error, {
        includeDetails: false,
        headers: { 'cache-control': 'no-store' },
      });
    }
  }, AUTH_RATE_LIMIT),
);
