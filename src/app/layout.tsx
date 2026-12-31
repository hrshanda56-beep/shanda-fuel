import type { Metadata, Viewport } from 'next';
import { ClerkProvider } from '@clerk/nextjs';
import { Inter } from 'next/font/google';
import { cookies } from 'next/headers';

// Design-system foundation first, then app-level styles. Order matters.
import '@/design-system/styles/tokens.css';
import '@/design-system/styles/base.css';
import '@/design-system/styles/components.css';
import '@/design-system/styles/tabs.css';
import '@/design-system/styles/shell.css';
import './globals.css';
import '@/design-system/styles/shell-phase1.css';
import '@/design-system/styles/reports.css';
import '@/design-system/styles/entry.css';
import '@/design-system/styles/approved-ui.css';
import '@/design-system/styles/my-shift.css';
import '@/design-system/styles/feedback.css';
import '@/design-system/styles/patterns.css';
import '@/design-system/styles/section-card.css';
import '@/design-system/styles/plan-cards.css';

import { FeedbackProvider } from '@/design-system/feedback-provider';
import { shellInitScript } from '@/design-system/shell-preferences';
import { themeInitScript } from '@/design-system/theme';
import { ClerkAvailabilityProvider } from '@/platform/auth/auth-mode';
import { isLocalDevBypassEnabled } from '@/platform/auth/dev-bypass';
import { LocaleProvider } from '@/platform/i18n/client';
import { htmlLang, LOCALE_COOKIE, parseLocale } from '@/platform/i18n/locale';

// One typeface on every device. next/font downloads Inter at build time and
// serves it from our own origin (CSP font-src 'self'), so there is no request
// to Google from the browser and no layout shift. tokens.css puts it first in
// --font-sans, with the system stack as the fallback while it loads.
const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
  axes: ['opsz'],
});

export const metadata: Metadata = {
  title: {
    default: 'Shanda Fuel',
    template: '%s · Shanda Fuel',
  },
  description: 'Fuel-station operations and financial control',
};

export const viewport: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f6f6f5' },
    { media: '(prefers-color-scheme: dark)', color: '#131312' },
  ],
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const locale = parseLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  const publishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  // The isolated owner-demo build has no Clerk session or product data path.
  // Every normal environment retains the Clerk provider.
  const clerkUnavailable = process.env.APP_ENV === 'demo' || isLocalDevBypassEnabled();
  const content = clerkUnavailable ? (
    children
  ) : (
    <ClerkProvider publishableKey={publishableKey} proxyUrl="/api/clerk">
      {children}
    </ClerkProvider>
  );
  return (
    // The init scripts may set data-theme / data-sidebar before hydration.
    // data-scroll-behavior: in-page anchors scroll smoothly; route changes jump.
    <html
      lang={htmlLang[locale]}
      data-scroll-behavior="smooth"
      className={inter.variable}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript + shellInitScript }} />
      </head>
      <body>
        <LocaleProvider locale={locale}>
          <FeedbackProvider>
            <ClerkAvailabilityProvider clerkAvailable={!clerkUnavailable}>
              {content}
            </ClerkAvailabilityProvider>
          </FeedbackProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
