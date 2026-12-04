'use client';

import { useClerk } from '@clerk/nextjs';
import { useSignIn } from '@clerk/nextjs/legacy';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '../primitives';
import { InviteCodeForm, JoinWorkspaceForm } from './invite-views';
import { ClerkLoginForm } from './clerk-login-form';
import {
  confirmInviteCode,
  signInInvitedPerson,
  type InviteSignInResource,
} from './invite-sign-in';

async function postJson(path: string, body: unknown): Promise<boolean> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  return response.ok;
}

export function NewInviteFlow({
  token,
  organisationName,
  email,
}: {
  token: string;
  organisationName: string;
  email: string;
}) {
  const router = useRouter();
  const { isLoaded, signIn, setActive } = useSignIn();
  const [stage, setStage] = useState<'password' | 'code' | 'login'>('password');
  const [wrongCode, setWrongCode] = useState(false);

  /** Start the session, accept the invitation and open the app. */
  async function enter(sessionId: string) {
    await setActive?.({ session: sessionId });
    const accepted = await postJson(`/api/invite/${encodeURIComponent(token)}/accept`, { token });
    // If acceptance fails the invitation page still offers the Accept button, now signed in.
    router.push(accepted ? '/' : `/invite/${token}`);
    router.refresh();
  }

  if (stage === 'login') return <ClerkLoginForm next={`/invite/${token}`} invited />;

  if (stage === 'code') {
    return (
      <InviteCodeForm
        email={email}
        wrongCode={wrongCode}
        verify={async (code) => {
          setWrongCode(false);
          const result = await confirmInviteCode(signIn as unknown as InviteSignInResource, code);
          if (result.kind === 'complete') {
            try {
              await enter(result.sessionId);
            } catch {
              setStage('login');
            }
          } else if (result.kind === 'wrong-code') {
            setWrongCode(true);
          } else {
            setStage('login');
          }
        }}
        resend={async () => {
          try {
            await (signIn as unknown as InviteSignInResource).prepareSecondFactor({
              strategy: 'email_code',
            });
            return true;
          } catch {
            return false;
          }
        }}
      />
    );
  }

  return (
    <JoinWorkspaceForm
      organisationName={organisationName}
      email={email}
      accept={async (password) => {
        if (
          !(await postJson(`/api/invite/${encodeURIComponent(token)}/signup`, { token, password }))
        ) {
          return { ok: false };
        }
        // The account now exists. Sign in with the password just chosen, so there is no second
        // sign-in form. Clerk still asks for its emailed code when it wants one.
        if (!isLoaded || !signIn) {
          setStage('login');
          return { ok: true };
        }
        const outcome = await signInInvitedPerson(
          signIn as unknown as InviteSignInResource,
          email,
          password,
        );
        if (outcome.kind === 'complete') {
          try {
            await enter(outcome.sessionId);
          } catch {
            setStage('login');
          }
        } else setStage(outcome.kind === 'code' ? 'code' : 'login');
        return { ok: true };
      }}
    />
  );
}

export function ExistingInviteFlow({ token }: { token: string }) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  async function accept() {
    setFailed(false);
    setLoading(true);
    try {
      if (!(await postJson(`/api/invite/${encodeURIComponent(token)}/accept`, { token }))) {
        setFailed(true);
        return;
      }
      router.push('/');
      router.refresh();
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section aria-labelledby="entry-title">
      <header className="entry-heading">
        <h1 id="entry-title">Join your new workspace</h1>
        <p>Your account is ready to join this organisation.</p>
      </header>
      <div className="entry-form">
        {failed ? (
          <p className="entry-alert" role="alert">
            We couldn&apos;t complete that. Try again, or ask your manager for a new invitation.
          </p>
        ) : null}
        <Button type="button" variant="primary" size="lg" block loading={loading} onClick={accept}>
          Accept invitation
        </Button>
      </div>
    </section>
  );
}

/** Someone is signed in, but not as the invited person. Accepting would only fail, so say so. */
export function WrongAccountInvite({ token, email }: { token: string; email: string }) {
  const { signOut } = useClerk();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  async function switchAccount() {
    setFailed(false);
    setLoading(true);
    try {
      await signOut({ redirectUrl: `/invite/${encodeURIComponent(token)}` });
    } catch {
      setFailed(true);
      setLoading(false);
    }
  }

  return (
    <section aria-labelledby="entry-title">
      <header className="entry-heading">
        <h1 id="entry-title">This invitation is for a different account</h1>
        <p>
          It was sent to {email}, but you are signed in as someone else. Sign out, then sign in or
          create your account with {email}.
        </p>
      </header>
      <div className="entry-form">
        {failed ? (
          <p className="entry-alert" role="alert">
            Sign out failed. Please try again.
          </p>
        ) : null}
        <Button
          type="button"
          variant="primary"
          size="lg"
          block
          loading={loading}
          onClick={() => void switchAccount()}
        >
          Sign out and continue
        </Button>
      </div>
    </section>
  );
}
