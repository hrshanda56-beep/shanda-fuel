import { NextResponse } from 'next/server';

import {
  DEV_BYPASS_COOKIE,
  isLocalDevBypassEnabled,
  newDevSignupId,
} from '@/platform/auth/dev-bypass';

export const dynamic = 'force-dynamic';

/** Local-only: start a throwaway sign-up identity instead of Clerk. 404 anywhere else. */
export async function POST(request: Request) {
  if (!isLocalDevBypassEnabled()) return new NextResponse(null, { status: 404 });
  const form = await request.formData();
  const response = NextResponse.redirect(new URL('/signup', request.url), 303);
  response.cookies.set(DEV_BYPASS_COOKIE, newDevSignupId(String(form.get('name') ?? '')), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
  });
  return response;
}
