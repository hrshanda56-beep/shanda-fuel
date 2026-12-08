/**
 * Local-development sign-in that never contacts Clerk (DEC-050).
 *
 * This is not a second auth provider: it only picks which already-provisioned
 * identity a local browser acts as. Every guard below must hold, so a deployed
 * build (or one pointed at a non-local database) can never enable it. This
 * module is deliberately free of server-only imports so the proxy can use it.
 */
export const DEV_BYPASS_COOKIE = 'shanda_dev_user';

function isLoopbackDatabase(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch {
    return false;
  }
}

export function isLocalDevBypassEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.DEV_AUTH_BYPASS !== '1') return false;
  if (env.NODE_ENV === 'production') return false;
  if ((env.APP_ENV ?? 'local') !== 'local') return false;
  if (env.VERCEL || env.VERCEL_ENV || env.CI === 'true') return false;
  // Both connection strings must be local; an unset URL is not proof of safety.
  if (!isLoopbackDatabase(env.DATABASE_URL)) return false;
  if (env.DATABASE_DIRECT_URL && !isLoopbackDatabase(env.DATABASE_DIRECT_URL)) return false;
  return true;
}

/** True only for `localhost`, `127.0.0.1` and `[::1]` (a port, if given, is ignored). */
export function isLoopbackHostname(host: string | null | undefined): boolean {
  if (!host) return false;
  try {
    const name = new URL(`http://${host.trim()}`).hostname.toLowerCase();
    return name === 'localhost' || name === '127.0.0.1' || name === '[::1]';
  } catch {
    return false;
  }
}

/**
 * Whether the server may accept a step-up without a Clerk check. Beyond the environment guards of
 * `isLocalDevBypassEnabled`, the request itself must have come to a loopback address: the URL, the
 * Host header and any forwarded host must all be loopback, so a LAN address or a tunnel never
 * qualifies.
 */
export function isLocalStepUpFallbackAllowed(
  request: { url: string; headers: { get(name: string): string | null } },
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!isLocalDevBypassEnabled(env)) return false;
  let urlHost: string;
  try {
    urlHost = new URL(request.url).hostname;
  } catch {
    return false;
  }
  if (!isLoopbackHostname(urlHost)) return false;
  if (!isLoopbackHostname(request.headers.get('host'))) return false;
  const forwarded = request.headers.get('x-forwarded-host');
  return forwarded === null || isLoopbackHostname(forwarded.split(',')[0]);
}

/**
 * Browser side: whether a screen may skip Clerk's own check and ask the server directly. Needs a
 * non-production build (Next replaces `process.env.NODE_ENV` at build time, so a production bundle
 * drops this branch), a loopback page address and a Clerk script that did not load. The server
 * decides regardless: this only stops the browser from trying where it can never be accepted.
 */
export function clientStepUpFallbackAllowed(input: {
  clerkLoaded: boolean;
  hostname: string;
  nodeEnv: string | undefined;
}): boolean {
  return !input.clerkLoaded && input.nodeEnv !== 'production' && isLoopbackHostname(input.hostname);
}

export type DevBypassUser = { label: string; providerUserId: string };

/** `DEV_AUTH_BYPASS_USERS="Local Owner:user_abc,Local Finance:user_def"` */
export function devBypassUsers(env: NodeJS.ProcessEnv = process.env): DevBypassUser[] {
  if (!isLocalDevBypassEnabled(env)) return [];
  return (env.DEV_AUTH_BYPASS_USERS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .flatMap((entry) => {
      const at = entry.lastIndexOf(':');
      if (at <= 0) return [];
      return [{ label: entry.slice(0, at).trim(), providerUserId: entry.slice(at + 1).trim() }];
    });
}

export function readDevBypassCookie(cookieHeader: string | null): string | null {
  for (const part of (cookieHeader ?? '').split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === DEV_BYPASS_COOKIE) return decodeURIComponent(rest.join('=')) || null;
  }
  return null;
}

/**
 * Local sign-up testing without Clerk: a throwaway identity that is not in the seeded list.
 * Only ever accepted while every guard above holds, and only with this exact id shape.
 */
const DEV_SIGNUP_ID = /^user_devsignup[a-z0-9]{1,24}$/;

export type DevSignupIdentity = { providerUserId: string; email: string };

export function newDevSignupId(label: string): string {
  const slug =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 16) || 'user';
  return `user_devsignup${slug}${Math.random().toString(36).slice(2, 8)}`;
}

export function devSignupIdentity(
  cookieHeader: string | null,
  env: NodeJS.ProcessEnv = process.env,
): DevSignupIdentity | null {
  if (!isLocalDevBypassEnabled(env)) return null;
  const id = readDevBypassCookie(cookieHeader);
  if (!id || !DEV_SIGNUP_ID.test(id)) return null;
  return { providerUserId: id, email: `${id}@local.example` };
}
