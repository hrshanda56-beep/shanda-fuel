import 'server-only';

import { auth, getAuth } from '@clerk/nextjs/server';

import { devSignupIdentity, isLocalDevBypassEnabled } from '../../platform/auth/dev-bypass';

/**
 * Who is signing up, from the verified session. On a local machine with the dev bypass on,
 * Clerk is never called (the proxy does not run it either); anywhere else only Clerk answers.
 */
export async function signupUserIdFromHeaders(headers: Headers): Promise<string | null> {
  if (isLocalDevBypassEnabled())
    return devSignupIdentity(headers.get('cookie'))?.providerUserId ?? null;
  return (await auth()).userId ?? null;
}

export function signupUserIdFromRequest(request: Request): string | null {
  if (isLocalDevBypassEnabled())
    return devSignupIdentity(request.headers.get('cookie'))?.providerUserId ?? null;
  const session = getAuth(request as unknown as Parameters<typeof getAuth>[0]);
  return session.isAuthenticated && session.userId ? session.userId : null;
}
