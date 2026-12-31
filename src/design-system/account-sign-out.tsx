'use client';

import { useClerk } from '@clerk/nextjs';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useT } from '@/platform/i18n/client';

import { forgetBell } from './notifications-cache';

export type AccountAuthProvider = 'CLERK';

export function AccountSignOutItem({
  provider = 'CLERK',
  localAuth = false,
}: {
  provider?: AccountAuthProvider;
  localAuth?: boolean;
}) {
  return localAuth ? <LocalSignOutItem /> : <ClerkSignOutItem provider={provider} />;
}

function ClerkSignOutItem(_props: { provider: AccountAuthProvider }) {
  const { signOut } = useClerk();
  const router = useRouter();
  return (
    <SignOutItem
      run={async () => {
        // Local dev sign-in keeps its own cookie, which Clerk knows nothing about. The route is
        // a 404 anywhere that sign-in is off, so this falls through to the normal Clerk sign-out.
        const dev = await fetch('/api/dev-login', {
          method: 'POST',
          body: new URLSearchParams({ user: '__signout' }),
          redirect: 'manual',
        }).catch(() => null);
        if (dev && dev.status !== 404) {
          router.replace('/dev-login');
          router.refresh();
          return;
        }
        // Go to the sign-in page as soon as the session ends, rather than via the home page.
        await signOut({ redirectUrl: '/login' });
        router.replace('/login');
        router.refresh();
      }}
    />
  );
}

function LocalSignOutItem() {
  const router = useRouter();
  return (
    <SignOutItem
      run={async () => {
        const dev = await fetch('/api/dev-login', {
          method: 'POST',
          body: new URLSearchParams({ user: '__signout' }),
          redirect: 'manual',
        });
        if (dev.status === 404) throw new Error('Local sign-out is unavailable');
        router.replace('/dev-login');
        router.refresh();
      }}
    />
  );
}

/** Sign-out busy and error states. */
function SignOutItem({ run }: { run: () => Promise<void> }) {
  const t = useT();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);

  async function signOut() {
    setPending(true);
    setError(false);
    // The next person signing in on this tab must not see the last one's notifications.
    forgetBell();
    try {
      await run();
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="account-menu-item"
        onClick={() => void signOut()}
        disabled={pending}
        aria-busy={pending || undefined}
      >
        {t(pending ? 'Signing out…' : 'Sign out')}
      </button>
      {error ? (
        <p className="account-menu-error" role="alert">
          {t('Sign out failed. Please try again.')}
        </p>
      ) : null}
    </>
  );
}
