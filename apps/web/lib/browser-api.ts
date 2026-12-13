/**
 * Which API routes browsers may reach through the web origin's `/api/v1/*` proxy (SM-015).
 *
 * The rewrite in next.config.ts forwards `/api/v1/<path>` to the private API. Without this list it would expose every
 * API route, including the internal `/public/*` reads the web server itself uses (sitemap: up to 50,000 rows per
 * call; profile reads), which CloudFront does not cache under `/api/*`. Browsers only need these:
 *  - auth, drafts, me: the app's own calls (lib/api.ts) and the data-export link;
 *  - admin: the admin pages (app/admin). The API itself requires the admin role and a recent sign-in (AdminGuard);
 *  - health: the deploy smoke test uses `/api/v1/health` as a deep readiness check (deploy.yml). The ALB now
 *    checks the web-only `/api/healthz` instead (SM-012).
 * Anything else answers 404 at the web tier and never reaches the API.
 */
export const BROWSER_API_ROUTES: ReadonlySet<string> = new Set(['auth', 'drafts', 'me', 'admin', 'health']);

const API_PREFIX = /^\/api\/v1(?=\/|$)/i;

/** For a request path: null if it is not an API path, otherwise whether the proxy may forward it. */
export function browserApiAllowed(pathname: string): boolean | null {
  if (!API_PREFIX.test(pathname)) return null;
  // Exact, case-sensitive match on the first segment: the API's routes are lower-case, and anything that is not
  // exactly one of them (encoded, mixed case, empty) is refused rather than interpreted.
  const first = pathname.replace(API_PREFIX, '').split('/')[1] ?? '';
  return BROWSER_API_ROUTES.has(first);
}
