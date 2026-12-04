import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AcceptInvitation } from './invite-views';

const mocks = vi.hoisted(() => ({
  accept: undefined as AcceptInvitation | undefined,
  fetch: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  create: vi.fn(),
  setActive: vi.fn(),
  prepare: vi.fn(),
}));
vi.mock('@clerk/nextjs/legacy', () => ({
  useSignIn: () => ({
    isLoaded: true,
    signIn: { create: mocks.create, prepareSecondFactor: mocks.prepare },
    setActive: mocks.setActive,
  }),
}));
vi.mock('@clerk/nextjs', () => ({ useClerk: () => ({}) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
}));
vi.mock('./invite-views', () => ({
  InviteCodeForm: () => null,
  JoinWorkspaceForm: (props: { accept: AcceptInvitation }) => {
    mocks.accept = props.accept;
    return null;
  },
}));
vi.mock('./clerk-login-form', () => ({ ClerkLoginForm: () => null }));

import { NewInviteFlow } from './invite-acceptance';

describe('invitation identity creation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', mocks.fetch);
    renderToStaticMarkup(
      createElement(NewInviteFlow, {
        token: 'invitation-token',
        organisationName: 'Inviting organisation',
        email: 'invited@example.com',
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('creates the identity, signs in with the chosen password and opens the app', async () => {
    mocks.fetch.mockResolvedValue(new Response('{}', { status: 201 }));
    mocks.create.mockResolvedValue({ status: 'complete', createdSessionId: 'sess_1' });
    expect(await mocks.accept?.('test-password')).toEqual({ ok: true });
    expect(mocks.fetch).toHaveBeenNthCalledWith(
      1,
      '/api/invite/invitation-token/signup',
      expect.objectContaining({
        method: 'POST',
        cache: 'no-store',
        body: JSON.stringify({ token: 'invitation-token', password: 'test-password' }),
      }),
    );
    expect(mocks.create).toHaveBeenCalledWith({
      identifier: 'invited@example.com',
      password: 'test-password',
    });
    expect(mocks.setActive).toHaveBeenCalledWith({ session: 'sess_1' });
    expect(mocks.fetch).toHaveBeenNthCalledWith(
      2,
      '/api/invite/invitation-token/accept',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(mocks.push).toHaveBeenCalledWith('/');
  });

  it('waits for the emailed code instead of opening the app when Clerk asks for one', async () => {
    mocks.fetch.mockResolvedValue(new Response('{}', { status: 201 }));
    mocks.create.mockResolvedValue({
      status: 'needs_client_trust',
      createdSessionId: null,
      supportedSecondFactors: [{ strategy: 'email_code', emailAddressId: 'idn_1' }],
    });
    expect(await mocks.accept?.('test-password')).toEqual({ ok: true });
    expect(mocks.prepare).toHaveBeenCalledWith({
      strategy: 'email_code',
      emailAddressId: 'idn_1',
    });
    expect(mocks.setActive).not.toHaveBeenCalled();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('does not proceed when the server refuses signup', async () => {
    mocks.fetch.mockResolvedValue(new Response('{}', { status: 403 }));
    expect(await mocks.accept?.('test-password')).toEqual({ ok: false });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.push).not.toHaveBeenCalled();
  });
});
