import type { NextConfig } from 'next';

// Clerk's bot protection loads its script from its own domain (a different subdomain per site),
// runs it in a blob worker and probes back to the same domain on a few ports. Nothing else is
// allowed from outside, and blob is allowed for workers only, not for scripts.
const clerkBotProtection = 'https://*.protect.clerk.com';
const clerkBotProtectionConnect = 'https://*.protect.clerk.com:*';
const scriptSource = `'self' 'unsafe-inline' ${clerkBotProtection}${
  process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''
}`;
const contentSecurityPolicy = (frameAncestors: 'none' | 'self', objectSource: 'none' | 'self') =>
  `default-src 'self'; base-uri 'self'; frame-ancestors '${frameAncestors}'; object-src '${objectSource}'; form-action 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src ${scriptSource}; worker-src 'self' blob:; connect-src 'self' ${clerkBotProtectionConnect}; font-src 'self' data:`;

const nextConfig: NextConfig = {
  // Keep browser validation separate from an already-running developer server.
  distDir: process.env.PLAYWRIGHT_PORT ? '.next-playwright' : '.next',
  // Keep the development badge clear of the sidebar's bottom-left controls. The browser tests turn
  // it off: at 320px it sits on top of the phone dock's More button and swallows their clicks.
  devIndicators: process.env.APP_ENV === 'test' ? false : { position: 'bottom-right' },
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: contentSecurityPolicy('none', 'none'),
          },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=()' },
        ],
      },
      {
        // The sales-document and release-note PDF routes may be shown inside our own pages (the "as
        // printed" preview). Only our own site may frame them; every other route stays unframeable.
        // The PDF viewer needs a same-origin object source, while the global policy keeps all other
        // responses closed.
        source: '/api/:module(sales-documents|release-notes)/:file(pdf|memo-pdf|preview)',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: contentSecurityPolicy('self', 'self'),
          },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        ],
      },
      {
        source: '/api/release-notes/pdf',
        headers: [
          { key: 'Content-Security-Policy', value: contentSecurityPolicy('self', 'self') },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        ],
      },
      {
        // A changed worker must be picked up on the next visit, never served from an old cache.
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
        ],
      },
    ];
  },
};

export default nextConfig;
