/**
 * SM-005 regression: anonymous draft creation requires a valid Turnstile token; signed-in users don't.
 * Runs the full API against the test Postgres and Redis (same setup as api.test.ts) with a Turnstile secret
 * configured and Cloudflare's siteverify endpoint stubbed.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createDb } from '@superme/db';
import { Redis } from 'ioredis';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://superme:superme@localhost:5432/superme_test';
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: TEST_DB, REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15',
  COOKIE_SECRET: 'test-secret-test-secret-test-secret-123', DEV_EXPOSE_OTP: 'true', APP_ORIGIN: 'http://localhost:3000',
  ANTHROPIC_API_KEY: '', TURNSTILE_SECRET: 'turnstile-test-secret', EMAIL_TRANSPORT: 'console'
});

// Cloudflare siteverify stub. A token "good-<action>[@host]" passes, solved for that action on that host
// (default localhost, the APP_ORIGIN host). `outage` simulates Cloudflare failing. Other URLs go to the real fetch.
const realFetch = globalThis.fetch;
const verified: string[] = [];
let outage: 'none' | 'html500' | 'garbage' | 'network' = 'none';
vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith('https://challenges.cloudflare.com/')) return realFetch(input, init);
  const token = new URLSearchParams(String(init?.body ?? '')).get('response') ?? '';
  verified.push(token);
  if (outage === 'network') throw new TypeError('fetch failed');
  if (outage === 'html500') return new Response('<html>502 Bad Gateway</html>', { status: 500, headers: { 'content-type': 'text/html' } });
  if (outage === 'garbage') return new Response('{"unexpected":true}', { headers: { 'content-type': 'application/json' } });
  const m = /^good-(\w+)(?:@(.+))?$/.exec(token);
  const answer = m ? { success: true, action: m[1], hostname: m[2] ?? 'localhost' } : { success: false, 'error-codes': ['invalid-input-response'] };
  return new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } });
});

const { createApp } = await import('../src/app.js');
const { resetConfig } = await import('../src/config.js');

let app: NestFastifyApplication;
const { pool } = createDb(TEST_DB, 1);
const STORY = 'Hi, I’m Clara Novak, a product designer in Prague. I design banking apps at Finlo and love pottery.';

async function post(url: string, payload: unknown, cookie = '') {
  const r = await app.inject({ method: 'POST', url, payload: payload as never, headers: { origin: 'http://localhost:3000', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) } });
  return { status: r.statusCode, body: JSON.parse(r.body || 'null'), cookies: r.cookies };
}

beforeAll(async () => {
  const api = path.resolve(import.meta.dirname, '..');
  execFileSync('psql', [TEST_DB, '-q', '-c', 'drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;'], { stdio: 'ignore' });
  execFileSync('node', [path.resolve(api, '../../packages/db/dist/migrate.js')], { env: { ...process.env, DATABASE_URL: TEST_DB }, stdio: 'ignore' });
  await new Redis(process.env.REDIS_URL!).flushdb();
  app = await createApp();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});
afterAll(async () => { await app?.close(); await pool.end(); vi.unstubAllGlobals(); });

describe('bot check on anonymous drafts (SM-005)', () => {
  it('an anonymous draft without a token is refused before anything is queued', async () => {
    const r = await post('/drafts', { story: STORY, focus: 'both' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('bot_check');
    expect(r.cookies.find((c) => c.name === 'sm_anon')).toBeUndefined();
  });

  it('an anonymous draft with a failed token is refused', async () => {
    const r = await post('/drafts', { story: STORY, focus: 'both', turnstileToken: 'forged' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('bot_check');
  });

  it('an anonymous draft with a valid token is accepted', async () => {
    const r = await post('/drafts', { story: STORY, focus: 'both', turnstileToken: 'good-draft' });
    expect(r.status).toBe(201);
    expect(verified).toContain('good-draft');
  });

  it('a signed-in user drafts without a token (already limited per account)', async () => {
    const req = await post('/auth/otp/request', { email: 'signed-in@example.com', turnstileToken: 'good-otp' });
    expect(req.status).toBe(200);
    const v = await post('/auth/otp/verify', { email: 'signed-in@example.com', code: req.body.devCode, acceptTerms: true, ageConfirmed: true });
    expect(v.status).toBe(200);
    const session = v.cookies.find((c) => c.name === 'sm_session')!;
    const before = verified.length;
    const r = await post('/drafts', { story: STORY, focus: 'both' }, `sm_session=${session.value}`);
    expect(r.status).toBe(201);
    expect(verified.length).toBe(before);
  });
});

describe('Turnstile verification policy (SM-018)', () => {
  const draft = (token: string) => post('/drafts', { story: STORY, focus: 'both', turnstileToken: token });
  const otp = (token: string, n: string) => post('/auth/otp/request', { email: `ts-${n}@example.com`, turnstileToken: token });
  const quietly = async <T>(fn: () => Promise<T>) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try { return await fn(); } finally { warn.mockRestore(); stdout.mockRestore(); }
  };

  it('a token solved on another site is refused', async () => {
    expect((await quietly(() => draft('good-draft@evil.example'))).body.error.code).toBe('bot_check');
  });

  it('a token solved for another form is refused, on both forms', async () => {
    expect((await quietly(() => draft('good-otp'))).body.error.code).toBe('bot_check');
    expect((await quietly(() => otp('good-draft', 'swap'))).body.error.code).toBe('bot_check');
    expect((await otp('good-otp', 'right')).status).toBe(200);
  });

  it('fails closed when Cloudflare is down or answers nonsense', async () => {
    for (const mode of ['html500', 'garbage', 'network'] as const) {
      outage = mode;
      try {
        const d = await quietly(() => draft('good-draft'));
        expect([d.status, d.body.error.code], mode).toEqual([503, 'bot_check_unavailable']);
        const o = await quietly(() => otp('good-otp', `down-${mode}`));
        expect([o.status, o.body.error.code], mode).toEqual([503, 'bot_check_unavailable']);
      } finally { outage = 'none'; }
    }
  });

  it('TURNSTILE_FAIL_OPEN=true admits requests during an outage, and only then', async () => {
    process.env.TURNSTILE_FAIL_OPEN = 'true';
    resetConfig();
    outage = 'html500';
    try {
      expect((await quietly(() => draft('good-draft'))).status).toBe(201);
      outage = 'none';
      expect((await quietly(() => draft('forged'))).body.error.code).toBe('bot_check');
      expect((await quietly(() => draft('good-otp'))).body.error.code).toBe('bot_check');
    } finally {
      outage = 'none';
      delete process.env.TURNSTILE_FAIL_OPEN;
      resetConfig();
    }
  });
});
