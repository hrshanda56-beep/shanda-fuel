'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Quietly asks the server again while a sign-up is waiting, so approval opens the app by itself. */
export function SignupStatusRefresh({ everyMs = 30_000 }: { everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, everyMs);
    return () => window.clearInterval(timer);
  }, [router, everyMs]);
  return null;
}
