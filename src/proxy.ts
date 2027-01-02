import { clerkMiddleware } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';

import { isDevOnlyPath, isDevOnlySurfaceAvailable } from '@/design-system/reference/availability';
import { isLocalDevBypassEnabled } from '@/platform/auth/dev-bypass';
import type { NextFetchEvent, NextRequest } from 'next/server';
import {
  carriesOrganisationSlug,
  pageUrlWithOrganisationId,
  resolveOrganisationSlug,
} from '@/modules/context/organisation-slug-rewrite';

// Clerk's Frontend API is accessed directly by the browser in development.
// Keep this proxy limited to session integration; resource authorization belongs
// to the route or service that consumes the authenticated request.
const clerkProxy = clerkMiddleware({
  // Server-side auth talks directly to Clerk; the browser still uses the
  // same-origin proxy path passed to ClerkProvider in app/layout.tsx.
  proxyUrl: '',
  frontendApiProxy: { enabled: true, path: '/api/clerk' },
});

export async function proxy(request: NextRequest, event: NextFetchEvent) {
  // Development-only pages never exist in a production build. Answer with a plain 404 here, before
  // anything renders, so the status does not depend on a page's own not-found handling.
  if (isDevOnlyPath(request.nextUrl.pathname) && !isDevOnlySurfaceAvailable()) {
    return new NextResponse(null, { status: 404 });
  }
  // The owner-demo route is a dedicated browser-local artifact with no Clerk
  // session. Keep the bypass limited to that exact route and explicit env;
  // every other request continues through Clerk middleware.
  if (
    process.env.APP_ENV === 'demo' &&
    (request.nextUrl.pathname === '/owner-demo' || request.nextUrl.pathname === '/owner-demo/')
  ) {
    return NextResponse.next();
  }
  // Local development only: guarded by isLocalDevBypassEnabled (never on a
  // deployed build or a non-local database); Clerk is not contacted at all.
  if (isLocalDevBypassEnabled()) return NextResponse.next();
  // `?org=<slug>` pages are served from the `?tenantId=<id>` form while the address bar keeps the
  // slug. Anything that does not resolve for this visitor continues unchanged.
  let slugTarget: URL | null = null;
  if (carriesOrganisationSlug(request.nextUrl, request.method)) {
    const organisationId = await resolveOrganisationSlug(
      request.nextUrl.origin,
      request.nextUrl.searchParams.get('org')!,
      {
        cookie: request.headers.get('cookie'),
        authorization: request.headers.get('authorization'),
      },
    );
    if (organisationId) slugTarget = pageUrlWithOrganisationId(request.nextUrl, organisationId);
  }

  const response = await clerkProxy(request, event);
  if (slugTarget) {
    const rewritten = response ?? NextResponse.next();
    rewritten.headers.delete('x-middleware-next');
    rewritten.headers.set('x-middleware-rewrite', slugTarget.toString());
    return rewritten;
  }
  if (!response) return NextResponse.next();

  // Clerk decorates its response with a rewrite to the current URL so the
  // authenticated request headers reach the route. Next 16 treats that
  // no-op rewrite as a fresh proxy invocation, which loops forever. The
  // override headers are sufficient when the rewrite does not change the
  // pathname or query string.
  const rewrite = response.headers.get('x-middleware-rewrite');
  if (rewrite) {
    const rewrittenUrl = new URL(rewrite, request.url);
    if (
      rewrittenUrl.pathname === request.nextUrl.pathname &&
      rewrittenUrl.search === request.nextUrl.search
    ) {
      response.headers.delete('x-middleware-rewrite');
      response.headers.set('x-middleware-next', '1');
    }
  }

  return response;
}

export const config = {
  matcher: [
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|png|jpg|jpeg|gif|svg|ico|webp|avif|woff2?|ttf|map|txt|xml|csv|pdf|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
    '/__clerk/:path*',
  ],
};
