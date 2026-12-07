import type { NextConfig } from 'next';

const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

// Next.js App Router needs inline scripts for hydration; nonces would force every page to render
// dynamically and lose CDN caching of public profiles, so script-src keeps 'unsafe-inline' with no third parties.
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
  // No inline event handlers (onerror=, onclick=…): the usual payload of injected HTML. React never renders them, so
  // this holds on cached pages without nonces (SM-008).
  "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  'frame-src https://challenges.cloudflare.com',
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'"
].join('; ');

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ['@superme/shared'],
  // Caps the stale-while-revalidate window CloudFront may use for ISR pages (default is 1 year).
  // With profile s-maxage=60 this bounds an edge copy to 5 minutes even if an invalidation is lost (SM-002).
  // Routes with revalidate >= expireTime (the sitemap) simply get no stale window.
  expireTime: 300,
  async rewrites() {
    // The browser talks to the API through the web origin, so session cookies stay first-party.
    return [{ source: '/api/v1/:path*', destination: `${API}/:path*` }];
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: csp },
        { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=(self)' }
      ]
    }];
  }
};

export default config;
