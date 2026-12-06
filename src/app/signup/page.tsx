import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { EntryShell } from '@/design-system/entry/entry-shell';
import { hasActiveSession } from '@/design-system/entry/session';
import { readOrganisationSignupState } from '@/modules/signup';
import { signupUserIdFromHeaders } from '@/modules/signup/identity';
import { isLocalDevBypassEnabled } from '@/platform/auth/dev-bypass';
import { SignupAccountStep } from '@/modules/signup/ui/account-step';
import { SignupCompanyStep } from '@/modules/signup/ui/company-step';

export const metadata: Metadata = {
  title: 'Create your company account',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function SignupPage() {
  const requestHeaders = await headers();
  const userId = await signupUserIdFromHeaders(requestHeaders);
  if (!userId) {
    return (
      <EntryShell>
        <SignupAccountStep localDev={isLocalDevBypassEnabled()} />
      </EntryShell>
    );
  }
  // A sign-up already made here is answered first: its owner can already resolve a session.
  const state = await readOrganisationSignupState(userId);
  if (state.status !== 'NONE') redirect('/signup/status');
  // Someone who already works in a company goes to it; nobody gets a second company here.
  if (await hasActiveSession(requestHeaders)) redirect('/workplace');
  return (
    <EntryShell>
      <SignupCompanyStep />
    </EntryShell>
  );
}
