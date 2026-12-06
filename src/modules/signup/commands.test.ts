import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@clerk/nextjs/server', () => ({ clerkClient: vi.fn() }));

import { AppError } from '../../platform/errors';
import { requestOrganisationSignup } from './commands';

const signingKey = { keyId: 'test-key', secret: 'test-secret-test-secret-test-secret' };
const account = async () => ({ email: 'owner@example.com' });

function fakeDatabase(execute = vi.fn(async () => [])) {
  return { execute } as never;
}

describe('requestOrganisationSignup (DEC-060)', () => {
  it('creates a pending organisation for the signed-in Clerk id and its verified email', async () => {
    const execute = vi.fn(async () => []);
    const result = await requestOrganisationSignup(
      'user_abc123',
      {
        organisationName: '  Acme Fuels ',
        ownerName: 'Pat Owner',
        firstStationName: 'Acme Forecourt',
      },
      { loadVerifiedAccount: account, database: fakeDatabase(execute), signingKey },
    );
    expect(result).toEqual({ status: 'PENDING', organisationName: 'Acme Fuels' });
    expect(execute).toHaveBeenCalledTimes(1);
    const rendered = JSON.stringify((execute.mock.calls[0] as unknown[])[0]);
    expect(rendered).toContain('user_abc123');
    expect(rendered).toContain('owner@example.com');
    expect(rendered).toContain('ACCESS.ORGANISATION_SIGNUP_REQUESTED');
    // Nothing secret is placed in the signed event.
    expect(rendered.toLowerCase()).not.toMatch(/password|secret|cookie/);
  });

  it('refuses an account whose email Clerk has not verified, before touching the database', async () => {
    const execute = vi.fn();
    await expect(
      requestOrganisationSignup(
        'user_abc123',
        { organisationName: 'Acme', ownerName: 'Pat', firstStationName: 'Acme Forecourt' },
        {
          loadVerifiedAccount: async () => {
            throw new AppError('FORBIDDEN', 'Verify your email address');
          },
          database: fakeDatabase(execute as never),
          signingKey,
        },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(execute).not.toHaveBeenCalled();
  });

  it('rejects bad input without calling Clerk or the database', async () => {
    const loadVerifiedAccount = vi.fn(account);
    const execute = vi.fn();
    await expect(
      requestOrganisationSignup(
        'user_abc123',
        { organisationName: 'A', ownerName: '' },
        { loadVerifiedAccount, database: fakeDatabase(execute as never), signingKey },
      ),
    ).rejects.toThrow();
    expect(loadVerifiedAccount).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('turns an already-registered account into a plain conflict', async () => {
    const execute = vi.fn(async () => {
      throw Object.assign(new Error('duplicate'), { code: '23505' });
    });
    await expect(
      requestOrganisationSignup(
        'user_abc123',
        { organisationName: 'Acme', ownerName: 'Pat Owner', firstStationName: 'Acme Forecourt' },
        { loadVerifiedAccount: account, database: fakeDatabase(execute as never), signingKey },
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('never takes the Clerk id or email from the request body', async () => {
    const execute = vi.fn(async () => []);
    await requestOrganisationSignup(
      'user_real',
      {
        organisationName: 'Acme',
        ownerName: 'Pat Owner',
        firstStationName: 'Acme Forecourt',
        clerkUserId: 'user_attacker',
        email: 'attacker@example.com',
      },
      { loadVerifiedAccount: account, database: fakeDatabase(execute), signingKey },
    );
    const rendered = JSON.stringify((execute.mock.calls[0] as unknown[])[0]);
    expect(rendered).toContain('user_real');
    expect(rendered).not.toContain('user_attacker');
    expect(rendered).not.toContain('attacker@example.com');
  });
});
