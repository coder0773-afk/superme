import { NextResponse, type NextRequest } from 'next/server';
import type { PublicProfileMetaDto } from '@superme/shared';
import { browserApiAllowed } from '@/lib/browser-api';
import { CLIENT_IP_HEADER, clientIpFromForwarded, trustedHops } from '@/lib/client-ip';
import { MISSING_EPOCH, parseProfilePath, RENDER_PREFIX } from '@/lib/profile-route';
import { API_INTERNAL } from '@/lib/site';

/**
 * Privacy gate for public profiles (SM-001, SM-002).
 *
 * Runs before Next's cache on every origin request. It asks the API, uncached, whether the profile is
 * visible now and what its current epoch is, then rewrites to a render keyed by that epoch. So:
 *  - a private, deleted or suspended profile is never served from any task's cache, purge or no purge;
 *  - an edit (such as hiding a field) changes the epoch, so an old render can never be served for it;
 *  - if the API can't answer, we fail closed (503, no-store) rather than serve possibly-stale content.
 * CloudFront holds a copy for at most s-maxage (60 s) plus a bounded stale window (next.config expireTime);
 * the worker's invalidation still clears it sooner.
 */
const META_TIMEOUT_MS = 3000;

const unavailable = () =>
  new NextResponse('Temporarily unavailable. Please try again shortly.', {
    status: 503,
    headers: { 'cache-control': 'no-store', 'retry-after': '5', 'content-type': 'text/plain; charset=utf-8' }
  });

/**
 * Same-origin URL for a rewrite or redirect. Note: Next compares a rewrite's origin with the address the server
 * is bound to, and NextURL renames loopback IPs to "localhost", so a server bound to 127.0.0.1 treats these
 * rewrites as external and loops. The container binds 0.0.0.0 (apps/web/Dockerfile), which is unaffected.
 */
const sameOrigin = (req: NextRequest, pathname: string, search = '') => new URL(`${pathname}${search}`, req.url);

const missing = (req: NextRequest) => NextResponse.rewrite(sameOrigin(req, `${RENDER_PREFIX}/${MISSING_EPOCH}`));

const HOPS = trustedHops();

/** Request headers for everything we pass on: the client-IP header is always ours, never the client's (SM-004). */
function forwardHeaders(req: NextRequest): Headers {
  const h = new Headers(req.headers);
  h.delete(CLIENT_IP_HEADER);
  const ip = clientIpFromForwarded(req.headers.get('x-forwarded-for'), HOPS);
  if (ip) h.set(CLIENT_IP_HEADER, ip);
  // Correlation id for the API's logs and the jobs it queues (SM-031). Always minted here, never taken from the
  // browser, so a client cannot plant ids in the logs.
  h.set('x-request-id', crypto.randomUUID());
  return h;
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const pass = () => NextResponse.next({ request: { headers: forwardHeaders(req) } });

  // The API proxy forwards only the routes browsers need (SM-015).
  const api = browserApiAllowed(pathname);
  if (api === false) {
    return NextResponse.json({ error: { code: 'not_found', message: 'Not found' } }, { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  if (api) return pass();

  // The internal render route is reachable only through the rewrite below.
  if (pathname === RENDER_PREFIX || pathname.startsWith(`${RENDER_PREFIX}/`)) return missing(req);

  const target = parseProfilePath(pathname);
  if (!target) return pass();

  // Canonical lowercase link (no API call needed).
  if (target.raw !== target.handle) {
    return NextResponse.redirect(sameOrigin(req, pathname.replace(`/${target.raw}`, `/${target.handle}`), req.nextUrl.search), 308);
  }

  let meta: PublicProfileMetaDto | null;
  try {
    const r = await fetch(`${API_INTERNAL}/public/profiles/${encodeURIComponent(target.handle)}/meta`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(META_TIMEOUT_MS)
    });
    if (r.status === 404) meta = null;
    else if (!r.ok) return unavailable();
    else meta = (await r.json()) as PublicProfileMetaDto;
  } catch {
    return unavailable();
  }

  if (!meta) return target.og ? new NextResponse(null, { status: 404, headers: { 'cache-control': 'no-store' } }) : missing(req);

  if ('redirect' in meta) {
    if (!/^[a-z0-9-]{3,30}$/.test(meta.redirect)) return unavailable();
    return NextResponse.redirect(sameOrigin(req, pathname.replace(`/${target.handle}`, `/${meta.redirect}`), req.nextUrl.search), 308);
  }

  if (!/^[a-z0-9]{1,64}$/.test(meta.epoch)) return unavailable();

  // The share image renders from fresh data itself; visibility is confirmed above.
  if (target.og) return pass();

  return NextResponse.rewrite(sameOrigin(req, `${RENDER_PREFIX}/${target.handle}/${meta.epoch}`, req.nextUrl.search));
}

export const config = {
  // Everything except Next's static assets. The API proxy (/api/v1/*, any case, any extension) MUST be included:
  // this is where the client-IP header is overwritten before the request is forwarded to the API (SM-004).
  matcher: ['/((?!_next/static/|_next/image).*)']
};
