import { isOrganisationSlug } from './routes';

/**
 * Pages read the organisation id from `?tenantId=`. A readable address (`?org=<slug>`) is turned
 * into that id once, at the edge, so no page has to know slugs exist. The lookup goes through the
 * authenticated context endpoint with the visitor's own cookies: a slug that is not in the
 * visitor's own organisation list simply does not resolve and the request continues unchanged.
 */
export function pageUrlWithOrganisationId(url: URL, organisationId: string): URL {
  const next = new URL(url);
  next.searchParams.delete('org');
  next.searchParams.set('tenantId', organisationId);
  return next;
}

/** True for page loads that carry a slug and no explicit id (the id form always wins). */
export function carriesOrganisationSlug(url: URL, method: string): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/_next/')) return false;
  const slug = url.searchParams.get('org');
  return Boolean(
    slug &&
    isOrganisationSlug(slug) &&
    !url.searchParams.has('tenantId') &&
    !url.searchParams.has('organisationId'),
  );
}

/**
 * Remembered answers, so switching stations inside one organisation does not ask the context
 * endpoint again on every page load. Keyed by a hash of the visitor's own sign-in token (Clerk
 * renews it about every minute) plus the slug, so one person's answer is never used for another.
 * Only a found id is kept. This is not an access decision: the rewritten page still checks the
 * person's access to that organisation on every request, exactly as for a `?tenantId=` link.
 */
const SLUG_FRESH_MS = 60_000;
const SLUG_MAX_ENTRIES = 500;
const slugAnswers = new Map<string, { id: string; at: number }>();

function sessionToken(headers: {
  cookie?: string | null;
  authorization?: string | null;
}): string | null {
  for (const part of headers.cookie?.split(';') ?? []) {
    const [name, ...value] = part.trim().split('=');
    if (name === '__session' && value.length > 0) return value.join('=');
  }
  return headers.authorization || null;
}

async function slugAnswerKey(token: string, slug: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0'));
  return `${hex.join('')}|${slug}`;
}

/** Tests only. */
export function forgetOrganisationSlugAnswers() {
  slugAnswers.clear();
}

export async function resolveOrganisationSlug(
  origin: string,
  slug: string,
  headers: { cookie?: string | null; authorization?: string | null },
  network: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<string | null> {
  const token = sessionToken(headers);
  const key = token ? await slugAnswerKey(token, slug) : null;
  const saved = key ? slugAnswers.get(key) : undefined;
  if (key && saved) {
    if (now() - saved.at < SLUG_FRESH_MS) return saved.id;
    slugAnswers.delete(key);
  }
  const id = await lookUpOrganisationSlug(origin, slug, headers, network);
  if (key && id) {
    slugAnswers.set(key, { id, at: now() });
    while (slugAnswers.size > SLUG_MAX_ENTRIES) {
      const oldest = slugAnswers.keys().next().value;
      if (oldest === undefined) break;
      slugAnswers.delete(oldest);
    }
  }
  return id;
}

async function lookUpOrganisationSlug(
  origin: string,
  slug: string,
  headers: { cookie?: string | null; authorization?: string | null },
  network: typeof fetch,
): Promise<string | null> {
  try {
    const lookup = new URL('/api/context', origin);
    lookup.searchParams.set('pathname', '/');
    lookup.searchParams.set('org', slug);
    const response = await network(lookup, {
      headers: {
        ...(headers.cookie ? { cookie: headers.cookie } : {}),
        ...(headers.authorization ? { authorization: headers.authorization } : {}),
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      data?: { current?: { organisationId?: unknown } | null };
    };
    const id = body.data?.current?.organisationId;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}
