/**
 * SM-004 regression, end to end through the production standalone server: whatever the client sends, the API
 * receives only the client-IP header that proxy.ts derived from the trusted X-Forwarded-For hops.
 *
 * The /api/v1 rewrite destination is fixed at build time (next.config.ts; `http://localhost:4000` unless
 * API_INTERNAL_URL is set during `next build`), so the mock API listens there. Requires a production build.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { assertBuilt, startTask, stopTasks, type Task } from './standalone';

const HEADER = 'x-superme-client-ip';
const seen = new Map<string, IncomingHttpHeaders>();
let api: Server;
const tasks: Task[] = [];

beforeAll(async () => {
  assertBuilt();
  api = createServer((req, res) => {
    seen.set(new URL(req.url ?? '/', 'http://x').pathname, req.headers);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
  // Dual-stack, because "localhost" may resolve to ::1 or 127.0.0.1.
  await new Promise<void>((ok, fail) => { api.once('error', fail); api.listen({ port: 4000, host: '::', ipv6Only: false }, () => ok()); });
  tasks.push(await startTask('ip', { TRUSTED_PROXY_HOPS: '2' }));
});

afterAll(async () => {
  await stopTasks(tasks);
  api?.close();
});

const call = (path: string, headers: Record<string, string>) =>
  fetch(`${tasks[0]!.url}${path}`, { headers, redirect: 'manual', signal: AbortSignal.timeout(15_000) });

/** What the API saw for `apiPath`, or undefined if the request never reached it. */
const received = (apiPath: string) => seen.get(apiPath)?.[HEADER];

describe('client IP forwarded to the API (SM-004)', () => {
  it('the API gets the viewer address CloudFront appended, not a spoofed X-Forwarded-For or client-IP header', async () => {
    const r = await call('/api/v1/me/probe-a', { 'x-forwarded-for': '6.6.6.6, 203.0.113.7, 198.51.100.1', [HEADER]: '6.6.6.6' });
    expect(r.status).toBe(200);
    expect(received('/me/probe-a')).toBe('203.0.113.7');
  });

  it('rotating X-Forwarded-For prefixes does not change the address the API sees', async () => {
    for (const [i, spoof] of ['1.2.3.4', '5.6.7.8, 9.9.9.9', '10.0.0.1'].entries()) {
      await call(`/api/v1/me/probe-rot-${i}`, { 'x-forwarded-for': `${spoof}, 203.0.113.7, 198.51.100.1` });
      expect(received(`/me/probe-rot-${i}`)).toBe('203.0.113.7');
    }
  });

  it('a spoofed client-IP header is removed when no usable address can be derived', async () => {
    await call('/api/v1/me/probe-b', { 'x-forwarded-for': '<script>, nonsense, 198.51.100.1', [HEADER]: '6.6.6.6' });
    expect(seen.has('/me/probe-b')).toBe(true);
    expect(received('/me/probe-b')).toBeUndefined();
  });

  it('paths with an extension or a different case cannot skip the header rewrite', async () => {
    await call('/api/v1/me/probe-c.json', { 'x-forwarded-for': '6.6.6.6, 203.0.113.7, 198.51.100.1', [HEADER]: '6.6.6.6' });
    expect(received('/me/probe-c.json')).toBe('203.0.113.7');
    await call('/API/v1/me/probe-d', { 'x-forwarded-for': '6.6.6.6, 203.0.113.7, 198.51.100.1', [HEADER]: '6.6.6.6' });
    // Either the upper-case path is not proxied at all, or it arrives with our header.
    if (seen.has('/me/probe-d')) expect(received('/me/probe-d')).toBe('203.0.113.7');
  });
});

describe('request correlation id (SM-031)', () => {
  it('the API gets a fresh id minted by the web tier, never the one the browser sent', async () => {
    await call('/api/v1/me/probe-rid-1', { 'x-request-id': 'planted-by-client-0001' });
    await call('/api/v1/me/probe-rid-2', {});
    const a = seen.get('/me/probe-rid-1')?.['x-request-id'];
    const b = seen.get('/me/probe-rid-2')?.['x-request-id'];
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(b).toMatch(/^[0-9a-f-]{36}$/);
    expect(a).not.toBe('planted-by-client-0001');
    expect(a).not.toBe(b);
  });
});

describe('browser access to the API is limited to the routes the app uses (SM-015)', () => {
  const xff = { 'x-forwarded-for': '203.0.113.7, 198.51.100.1' };
  it('internal public reads are not reachable through the web origin, in any spelling', async () => {
    for (const path of [
      '/api/v1/public/sitemap', '/api/v1/public/profiles/someone', '/api/v1/public/profiles/someone/meta',
      '/API/v1/public/sitemap', '/api/v1/Public/sitemap', '/api/v1/%70ublic/sitemap', '/api/v1/me/../public/sitemap',
      '/api/v1/me/%2e%2e/public/sitemap', '/api/v1//public/sitemap', '/api/v1', '/api/v1/', '/api/v1/unknown'
    ]) {
      let r = await call(path, xff);
      // Next normalises some spellings (such as "//") with a redirect first; the normalised path must then be refused.
      if (r.status === 308) r = await call(new URL(r.headers.get('location')!, 'http://x').pathname, xff);
      expect(r.status, path).toBe(404);
      expect(r.headers.get('cache-control'), path).toBe('no-store');
    }
    expect([...seen.keys()].filter((p) => /public|unknown|^\/?$/i.test(p))).toEqual([]);
  });

  it('the routes the app uses still reach the API', async () => {
    for (const p of ['/auth/otp/request', '/drafts', '/me', '/me/export', '/health']) {
      expect((await call(`/api/v1${p}`, xff)).status, p).toBe(200);
      expect(seen.has(p), p).toBe(true);
    }
  });
});
