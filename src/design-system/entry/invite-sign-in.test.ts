import { describe, expect, it, vi } from 'vitest';

import {
  confirmInviteCode,
  signInInvitedPerson,
  type InviteSignInResource,
} from './invite-sign-in';

function resource(overrides: Partial<InviteSignInResource> = {}): InviteSignInResource {
  return {
    create: vi.fn(),
    prepareSecondFactor: vi.fn().mockResolvedValue({}),
    attemptSecondFactor: vi.fn(),
    ...overrides,
  };
}

describe('signing in a newly invited person', () => {
  it('completes when Clerk needs nothing more', async () => {
    const signIn = resource({
      create: vi.fn().mockResolvedValue({ status: 'complete', createdSessionId: 'sess_1' }),
    });
    expect(await signInInvitedPerson(signIn, 'a@example.com', 'pw')).toEqual({
      kind: 'complete',
      sessionId: 'sess_1',
    });
  });

  it('asks Clerk to email the code when it requires one', async () => {
    const signIn = resource({
      create: vi.fn().mockResolvedValue({
        status: 'needs_client_trust',
        createdSessionId: null,
        supportedSecondFactors: [{ strategy: 'email_code', emailAddressId: 'idn_1' }],
      }),
    });
    expect(await signInInvitedPerson(signIn, 'a@example.com', 'pw')).toEqual({ kind: 'code' });
    expect(signIn.prepareSecondFactor).toHaveBeenCalledWith({
      strategy: 'email_code',
      emailAddressId: 'idn_1',
    });
  });

  it('falls back to the sign-in form for any other step, factor or error', async () => {
    const other = resource({
      create: vi.fn().mockResolvedValue({ status: 'needs_new_password', createdSessionId: null }),
    });
    expect(await signInInvitedPerson(other, 'a@example.com', 'pw')).toEqual({ kind: 'fallback' });
    const noEmail = resource({
      create: vi.fn().mockResolvedValue({
        status: 'needs_second_factor',
        createdSessionId: null,
        supportedSecondFactors: [{ strategy: 'totp' }],
      }),
    });
    expect(await signInInvitedPerson(noEmail, 'a@example.com', 'pw')).toEqual({
      kind: 'fallback',
    });
    const failing = resource({ create: vi.fn().mockRejectedValue(new Error('network')) });
    expect(await signInInvitedPerson(failing, 'a@example.com', 'pw')).toEqual({
      kind: 'fallback',
    });
  });
});

describe('confirming the emailed code', () => {
  it('completes with the right code', async () => {
    const signIn = resource({
      attemptSecondFactor: vi
        .fn()
        .mockResolvedValue({ status: 'complete', createdSessionId: 'sess_2' }),
    });
    expect(await confirmInviteCode(signIn, ' 123456 ')).toEqual({
      kind: 'complete',
      sessionId: 'sess_2',
    });
    expect(signIn.attemptSecondFactor).toHaveBeenCalledWith({
      strategy: 'email_code',
      code: '123456',
    });
  });

  it('lets the person retry after a wrong or expired code', async () => {
    const signIn = resource({
      attemptSecondFactor: vi.fn().mockRejectedValue({ errors: [{ code: 'form_code_incorrect' }] }),
    });
    expect(await confirmInviteCode(signIn, '000000')).toEqual({ kind: 'wrong-code' });
  });

  it('falls back on any other failure', async () => {
    const signIn = resource({ attemptSecondFactor: vi.fn().mockRejectedValue(new Error('x')) });
    expect(await confirmInviteCode(signIn, '000000')).toEqual({ kind: 'fallback' });
  });
});
