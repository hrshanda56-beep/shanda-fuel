import { describe, expect, it } from 'vitest';

import {
  clientStepUpFallbackAllowed,
  devBypassUsers,
  devSignupIdentity,
  isLocalDevBypassEnabled,
  isLocalStepUpFallbackAllowed,
  newDevSignupId,
  readDevBypassCookie,
} from './dev-bypass';

const local = {
  DEV_AUTH_BYPASS: '1',
  NODE_ENV: 'development',
  APP_ENV: 'local',
  DATABASE_URL: 'postgresql://u:p@127.0.0.1:54331/db',
} as unknown as NodeJS.ProcessEnv;

describe('local dev bypass guard', () => {
  it('is on only when every local guard holds', () => {
    expect(isLocalDevBypassEnabled(local)).toBe(true);
  });

  it.each([
    ['flag missing', { DEV_AUTH_BYPASS: undefined }],
    ['production build', { NODE_ENV: 'production' }],
    ['staging', { APP_ENV: 'staging' }],
    ['production env', { APP_ENV: 'production' }],
    ['vercel', { VERCEL: '1' }],
    ['vercel env', { VERCEL_ENV: 'preview' }],
    ['ci', { CI: 'true' }],
    ['remote database', { DATABASE_URL: 'postgresql://u:p@ep-x.neon.tech/db' }],
    ['missing database url', { DATABASE_URL: undefined }],
    ['remote direct url', { DATABASE_DIRECT_URL: 'postgresql://u:p@db.neon.tech/db' }],
  ])('is off for %s', (_name, override) => {
    expect(isLocalDevBypassEnabled({ ...local, ...override } as NodeJS.ProcessEnv)).toBe(false);
  });

  it('lists no users when disabled', () => {
    expect(
      devBypassUsers({ ...local, DEV_AUTH_BYPASS: '0', DEV_AUTH_BYPASS_USERS: 'A:user_1' }),
    ).toEqual([]);
  });

  it('parses labelled users', () => {
    expect(
      devBypassUsers({ ...local, DEV_AUTH_BYPASS_USERS: 'Local Owner:user_1, Bad, Fin:user_2' }),
    ).toEqual([
      { label: 'Local Owner', providerUserId: 'user_1' },
      { label: 'Fin', providerUserId: 'user_2' },
    ]);
  });

  it('reads the cookie', () => {
    expect(readDevBypassCookie('a=b; shanda_dev_user=user_1')).toBe('user_1');
    expect(readDevBypassCookie(null)).toBeNull();
  });
});

describe('local dev sign-up identity', () => {
  const cookie = 'shanda_dev_user=user_devsignuptest1abc';

  it('is accepted only with every local guard', () => {
    expect(devSignupIdentity(cookie, local)).toEqual({
      providerUserId: 'user_devsignuptest1abc',
      email: 'user_devsignuptest1abc@local.example',
    });
  });

  it.each([
    ['flag missing', { DEV_AUTH_BYPASS: undefined }],
    ['production build', { NODE_ENV: 'production' }],
    ['vercel', { VERCEL: '1' }],
    ['remote database', { DATABASE_URL: 'postgresql://u:p@ep-x.neon.tech/db' }],
  ])('is rejected for %s', (_name, override) => {
    expect(devSignupIdentity(cookie, { ...local, ...override } as NodeJS.ProcessEnv)).toBeNull();
  });

  it('rejects ids that are not the throwaway shape', () => {
    expect(devSignupIdentity('shanda_dev_user=user_abc', local)).toBeNull();
    expect(devSignupIdentity('shanda_dev_user=user_devsignupA;x', local)).toBeNull();
    expect(devSignupIdentity(null, local)).toBeNull();
  });

  it('generates ids of the accepted shape', () => {
    expect(devSignupIdentity(`shanda_dev_user=${newDevSignupId('Ünï Co!')}`, local)).not.toBeNull();
  });
});

describe('local step-up fallback gate', () => {
  const asRequest = (url: string, headers: Record<string, string> = {}) => ({
    url,
    headers: {
      get: (name: string) => headers[name.toLowerCase()] ?? null,
    },
  });
  const here = asRequest('http://localhost:3000/api/auth/step-up', { host: 'localhost:3000' });

  it('is allowed only for a local build, local database and loopback request', () => {
    expect(isLocalStepUpFallbackAllowed(here, local)).toBe(true);
    expect(
      isLocalStepUpFallbackAllowed(
        asRequest('http://127.0.0.1:3000/x', { host: '127.0.0.1:3000' }),
        local,
      ),
    ).toBe(true);
    expect(
      isLocalStepUpFallbackAllowed(asRequest('http://[::1]:3000/x', { host: '[::1]:3000' }), local),
    ).toBe(true);
  });

  it.each([
    ['production build', { NODE_ENV: 'production' }],
    ['production build with every other guard', { NODE_ENV: 'production', APP_ENV: 'local' }],
    ['deployed environment', { APP_ENV: 'production' }],
    ['staging', { APP_ENV: 'staging' }],
    ['vercel', { VERCEL: '1' }],
    ['ci', { CI: 'true' }],
    ['flag off', { DEV_AUTH_BYPASS: '0' }],
    ['remote database', { DATABASE_URL: 'postgresql://u:p@ep-x.neon.tech/db' }],
  ])('is refused for %s even on localhost', (_name, override) => {
    expect(isLocalStepUpFallbackAllowed(here, { ...local, ...override } as NodeJS.ProcessEnv)).toBe(
      false,
    );
  });

  it.each([
    ['a public host', 'https://fuel.shandahr.com/api/auth/step-up', { host: 'fuel.shandahr.com' }],
    ['a LAN address', 'http://192.168.1.20:3000/x', { host: '192.168.1.20:3000' }],
    ['a look-alike name', 'http://localhost.evil.example/x', { host: 'localhost.evil.example' }],
    [
      'a loopback URL with a public Host header',
      'http://localhost:3000/x',
      { host: 'evil.example' },
    ],
    [
      'a tunnel forwarding a public host',
      'http://localhost:3000/x',
      { host: 'localhost:3000', 'x-forwarded-host': 'abc.ngrok.app' },
    ],
    ['a missing Host header', 'http://localhost:3000/x', {}],
  ])('is refused for %s even with every environment guard', (_name, url, headers) => {
    expect(isLocalStepUpFallbackAllowed(asRequest(url, headers), local)).toBe(false);
  });

  it('is refused for an unparsable request address', () => {
    expect(isLocalStepUpFallbackAllowed(asRequest('not a url', { host: 'localhost' }), local)).toBe(
      false,
    );
  });

  it('is refused when the environment is empty', () => {
    expect(isLocalStepUpFallbackAllowed(here, {} as NodeJS.ProcessEnv)).toBe(false);
  });
});

describe('browser step-up fallback gate', () => {
  it('is used only when Clerk did not load, outside production, on a loopback page', () => {
    const ok = { clerkLoaded: false, hostname: 'localhost', nodeEnv: 'development' };
    expect(clientStepUpFallbackAllowed(ok)).toBe(true);
    expect(clientStepUpFallbackAllowed({ ...ok, hostname: '127.0.0.1' })).toBe(true);
    expect(clientStepUpFallbackAllowed({ ...ok, clerkLoaded: true })).toBe(false);
    expect(clientStepUpFallbackAllowed({ ...ok, nodeEnv: 'production' })).toBe(false);
    expect(clientStepUpFallbackAllowed({ ...ok, hostname: 'fuel.shandahr.com' })).toBe(false);
    expect(clientStepUpFallbackAllowed({ ...ok, hostname: '192.168.1.20' })).toBe(false);
    expect(clientStepUpFallbackAllowed({ ...ok, hostname: '' })).toBe(false);
  });

  it('is never used in a production build, on any host, whether or not Clerk loaded', () => {
    for (const hostname of ['localhost', '127.0.0.1', '[::1]', 'fuel.shandahr.com', '']) {
      for (const clerkLoaded of [true, false]) {
        expect(clientStepUpFallbackAllowed({ clerkLoaded, hostname, nodeEnv: 'production' })).toBe(
          false,
        );
      }
    }
  });
});
