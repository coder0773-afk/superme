import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { auditLog, createDb, drafts, eq, handles, profiles, profileVersions, sessions, sql, users } from '@superme/db';
import { Redis } from 'ioredis';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://superme:superme@localhost:5432/superme_test';
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: TEST_DB, REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15',
  COOKIE_SECRET: 'test-secret-test-secret-test-secret-123', DEV_EXPOSE_OTP: 'true', APP_ORIGIN: 'http://localhost:3000',
  ANTHROPIC_API_KEY: '', TURNSTILE_SECRET: '', EMAIL_TRANSPORT: 'console'
});

const { createApp } = await import('../src/app.js');
const { AiGateway } = await import('../src/ai/ai-gateway.js');
const { runDraft, sweepStuckDrafts, STUCK_DRAFT_MS } = await import('../src/jobs/drafts.js');
const { deleteExpired } = await import('../src/jobs/maintenance.js');
const { resetConfig } = await import('../src/config.js');
const { QUEUES } = await import('../src/infra/tokens.js');

let app: NestFastifyApplication;
const { db, pool } = createDb(TEST_DB, 2);
const ai = new AiGateway({ apiKey: '', model: '', timeoutMs: 0 });
const ORIGIN = { origin: 'http://localhost:3000' };
const STORY = 'Hi, I’m Clara Novak, a product designer in Prague. I design banking apps at Finlo and have 8 years of experience. Outside work I love pottery and trail running. Open to mentoring and freelance projects. Reach me at clara@example.com.';

/** Minimal cookie jar over fastify.inject. */
class Browser {
  jar: Record<string, string> = {};
  /** Optional client address (as the web tier forwards it), so tests needing many sign-ins don't share one IP limit. */
  constructor(private readonly ip?: string) {}
  async req(method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) {
    const r = await app.inject({
      method: method as 'GET', url, payload: payload as never,
      headers: { ...ORIGIN, ...(payload ? { 'content-type': 'application/json' } : {}), ...(this.ip ? { 'x-superme-client-ip': this.ip } : {}), cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '), ...headers }
    });
    for (const c of r.cookies) { if (c.value && (!c.maxAge || c.maxAge > 0) && !(c.expires && new Date(c.expires) < new Date())) this.jar[c.name] = c.value; else delete this.jar[c.name]; }
    return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
  }
  async signIn(email: string) {
    const r = await this.req('POST', '/auth/otp/request', { email });
    expect(r.status).toBe(200);
    const v = await this.req('POST', '/auth/otp/verify', { email, code: r.body.devCode, acceptTerms: true, ageConfirmed: true });
    expect(v.status).toBe(200);
    return v.body;
  }
  /** Deletes the signed-in account the way the dashboard does: ask for a deletion code, then send it (SM-019). */
  async deleteAccount() {
    const c = await this.req('POST', '/me/delete/code');
    expect(c.status).toBe(200);
    return this.req('DELETE', '/me', { code: c.body.devCode });
  }
}

async function makeReady(id: string) {
  await runDraft(db, ai, { data: { draftId: id, kind: 'generate' }, attemptsMade: 0, opts: { attempts: 2 } });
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
afterAll(async () => { await app?.close(); await pool.end(); });

describe('three-step flow', () => {
  it('drafts without an account, verifies, publishes and serves publicly', async () => {
    const b = new Browser();
    const d = await b.req('POST', '/drafts', { story: STORY, focus: 'both' });
    expect(d.status).toBe(201);
    expect(b.jar.sm_anon).toBeTruthy();
    await makeReady(d.body.id);
    const got = await b.req('GET', `/drafts/${d.body.id}`);
    expect(got.body.status).toBe('ready');
    expect(got.body.content.name).toBe('Clara Novak');

    // Another browser can't read it
    expect((await new Browser().req('GET', `/drafts/${d.body.id}`)).status).toBe(404);

    // Review edits are saved
    const edited = { ...got.body.content, headline: 'Product designer making banking feel human' };
    expect((await b.req('PUT', `/drafts/${d.body.id}`, { content: edited })).status).toBe(200);

    // Step 2: verify email claims the draft
    const v = await b.signIn('clara@example.com');
    expect(v.created).toBe(true);
    expect(b.jar.sm_session).toBeTruthy();
    expect(b.jar.sm_anon).toBeUndefined();

    // Step 3: publish
    const p = await b.req('POST', '/me/profile/publish', { draftId: d.body.id, mode: 'indexed' });
    expect(p.status).toBe(200);
    expect(p.body.handle).toMatch(/^clara-novak-[0-9a-hjkmnp-tv-z]{8}$/);
    expect(p.body.content.headline).toBe('Product designer making banking feel human');

    const pub = await b.req('GET', `/public/profiles/${p.body.handle}`);
    expect(pub.status).toBe(200);
    expect(pub.body.mode).toBe('indexed');
    const sm = await b.req('GET', '/public/sitemap');
    expect(sm.body.map((x: { handle: string }) => x.handle)).toContain(p.body.handle);

    // Hide email from visitors
    const vis = { ...p.body.visibility, email: false };
    await b.req('PUT', '/me/profile', { visibility: vis });
    expect((await b.req('GET', `/public/profiles/${p.body.handle}`)).body.content.contact.email).toBe('');

    // Link-only: served but out of the sitemap
    await b.req('PUT', '/me/profile/mode', { mode: 'link' });
    expect((await b.req('GET', `/public/profiles/${p.body.handle}`)).body.mode).toBe('link');
    expect((await b.req('GET', '/public/sitemap')).body.map((x: { handle: string }) => x.handle)).not.toContain(p.body.handle);

    // Private: indistinguishable from missing
    await b.req('PUT', '/me/profile/mode', { mode: 'private' });
    expect((await b.req('GET', `/public/profiles/${p.body.handle}`)).status).toBe(404);
  });
});

describe('public privacy check (SM-001)', () => {
  it('meta reflects visibility and changes its epoch on every visible change; responses are never cacheable', async () => {
    const b = new Browser();
    const d = await b.req('POST', '/drafts', { story: STORY, focus: 'both' });
    await makeReady(d.body.id);
    await b.signIn('meta-check@example.com');
    const p = await b.req('POST', '/me/profile/publish', { draftId: d.body.id, mode: 'link' });
    expect(p.status).toBe(200);
    const h = p.body.handle as string;
    const meta = async () => {
      const r = await app.inject({ method: 'GET', url: `/public/profiles/${h}/meta` });
      expect(r.headers['cache-control']).toBe('no-store');
      return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
    };
    const epochs = new Set<string>();
    const take = async () => { const m = await meta(); expect(m.status).toBe(200); expect(m.body.handle).toBe(h); expect(m.body.epoch).toMatch(/^[a-z0-9]{1,64}$/); epochs.add(m.body.epoch); return m.body.epoch as string; };

    const e0 = await take();
    expect(await take()).toBe(e0); // stable while nothing changes
    const full = await app.inject({ method: 'GET', url: `/public/profiles/${h}` });
    expect(full.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(full.body).epoch).toBe(e0); // page data and the check agree

    await b.req('PUT', '/me/profile', { visibility: { ...p.body.visibility, email: false } });
    await take();
    await b.req('POST', '/me/profile/cover/shuffle');
    await take();
    await b.req('PUT', '/me/profile/mode', { mode: 'indexed' });
    await take();
    expect(epochs.size).toBe(4); // each change produced a new epoch

    await b.req('PUT', '/me/profile/mode', { mode: 'private' });
    expect((await meta()).status).toBe(404);
    await b.req('PUT', '/me/profile/mode', { mode: 'link' });
    const seen = new Set(epochs);
    expect(seen.has(await take())).toBe(false); // back to public: a new epoch, never an old render's

    expect((await app.inject({ method: 'GET', url: '/public/profiles/nobody-here-zz/meta' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/public/profiles/%2e%2e/meta' })).statusCode).toBe(404);
  });
});

describe('client IP (SM-004)', () => {
  it('ignores X-Forwarded-For; uses the web tier header when valid, else the socket peer', async () => {
    const { clientIp } = await import('../src/common/request.js');
    const req = (headers: Record<string, string>) => ({ headers, socket: { remoteAddress: '10.0.1.5' }, ip: '10.0.1.5' }) as never;
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4' }))).toBe('10.0.1.5');
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4', 'x-superme-client-ip': '203.0.113.7' }))).toBe('203.0.113.7');
    expect(clientIp(req({ 'x-superme-client-ip': '2001:db8::7' }))).toBe('2001:db8::7');
    expect(clientIp(req({ 'x-superme-client-ip': 'not-an-ip' }))).toBe('10.0.1.5');
    expect(clientIp(req({ 'x-superme-client-ip': '203.0.113.7, 6.6.6.6' }))).toBe('10.0.1.5');
  });

  it('the per-IP code-request limit holds while X-Forwarded-For rotates', async () => {
    const b = new Browser();
    const ip = { 'x-superme-client-ip': '192.0.2.44' }; // what the web tier would send for this visitor
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) {
      const r = await b.req('POST', '/auth/otp/request', { email: `xff-${i}@example.com` }, { ...ip, 'x-forwarded-for': `10.9.${i}.${i}` });
      statuses.push(r.status);
    }
    expect(statuses.slice(0, 20).every((s) => s === 200)).toBe(true);
    expect(statuses[20]).toBe(429);
  });
});

describe('auth', () => {
  it('rejects wrong codes and locks after 5 tries', async () => {
    const b = new Browser();
    await b.req('POST', '/auth/otp/request', { email: 'lock@example.com' });
    for (let i = 0; i < 5; i++) expect((await b.req('POST', '/auth/otp/verify', { email: 'lock@example.com', code: '000000', acceptTerms: true, ageConfirmed: true })).body.error.code).toBe('wrong_code');
    expect((await b.req('POST', '/auth/otp/verify', { email: 'lock@example.com', code: '000000', acceptTerms: true, ageConfirmed: true })).body.error.code).toBe('too_many_attempts');
  });
  it('enforces resend cooldown', async () => {
    const b = new Browser();
    expect((await b.req('POST', '/auth/otp/request', { email: 'cool@example.com' })).status).toBe(200);
    const r = await b.req('POST', '/auth/otp/request', { email: 'cool@example.com' });
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe('resend_too_soon');
  });
  it('requires consent and age confirmation', async () => {
    const b = new Browser();
    const r = await b.req('POST', '/auth/otp/request', { email: 'young@example.com' });
    const v = await b.req('POST', '/auth/otp/verify', { email: 'young@example.com', code: r.body.devCode, acceptTerms: true, ageConfirmed: false });
    expect(v.status).toBe(400);
    expect(v.body.error.code).toBe('consent_required');
    // The code was not used up, so the person can tick the box and continue
    const ok = await b.req('POST', '/auth/otp/verify', { email: 'young@example.com', code: r.body.devCode, acceptTerms: true, ageConfirmed: true });
    expect(ok.status).toBe(200);
  });
  it('returning users sign in without re-consenting', async () => {
    const b = new Browser();
    await b.signIn('back@example.com');
    await b.req('POST', '/auth/sign-out');
    const c = new Browser();
    const r = await c.req('POST', '/auth/otp/request', { email: 'back@example.com' });
    expect((await c.req('POST', '/auth/otp/verify', { email: 'back@example.com', code: r.body.devCode })).status).toBe(200);
  });
  it('a wrong code gets the same answer whether or not the email has an account (SM-010)', async () => {
    const owner = new Browser();
    await owner.signIn('enum-known@example.com');
    const probe = async (email: string) => {
      const b = new Browser();
      const r = await b.req('POST', '/auth/otp/request', { email });
      const wrong = r.body.devCode === '111111' ? '222222' : '111111';
      const v = await b.req('POST', '/auth/otp/verify', { email, code: wrong });
      return { status: v.status, error: v.body.error };
    };
    const known = await probe('enum-known@example.com');
    const unknown = await probe('enum-unknown@example.com');
    expect(known).toEqual(unknown);
    expect(known.error.code).toBe('wrong_code');
  });
  it('a new account is asked for consent only after a correct code, and that code still works once (SM-010)', async () => {
    const b = new Browser();
    const r = await b.req('POST', '/auth/otp/request', { email: 'enum-new@example.com' });
    const ask = await b.req('POST', '/auth/otp/verify', { email: 'enum-new@example.com', code: r.body.devCode });
    expect([ask.status, ask.body.error.code]).toEqual([400, 'consent_required']);
    const body = { email: 'enum-new@example.com', code: r.body.devCode, acceptTerms: true, ageConfirmed: true };
    expect((await b.req('POST', '/auth/otp/verify', body)).status).toBe(200);
    expect((await new Browser().req('POST', '/auth/otp/verify', body)).body.error.code).toBe('code_expired');
  });
  it('blocks cross-site writes and unauthenticated reads', async () => {
    const b = new Browser();
    expect((await b.req('POST', '/drafts', { story: STORY }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await b.req('GET', '/me')).status).toBe(401);
  });
  it('signs out', async () => {
    const b = new Browser();
    await b.signIn('out@example.com');
    expect((await b.req('GET', '/me')).status).toBe(200);
    expect((await b.req('POST', '/auth/sign-out')).status).toBe(200);
    expect((await b.req('GET', '/me')).status).toBe(401);
  });
});

describe('ownership and limits', () => {
  it('one user cannot publish another user’s draft', async () => {
    const a = new Browser(); const bb = new Browser();
    const d = await a.req('POST', '/drafts', { story: STORY });
    await makeReady(d.body.id);
    await a.signIn('owner-a@example.com');
    await bb.signIn('owner-b@example.com');
    expect((await bb.req('POST', '/me/profile/publish', { draftId: d.body.id, mode: 'link' })).status).toBe(404);
    expect((await bb.req('GET', `/drafts/${d.body.id}`)).status).toBe(404);
  });
  it('caps anonymous drafts', async () => {
    const b = new Browser();
    for (let i = 0; i < 3; i++) expect((await b.req('POST', '/drafts', { story: STORY })).status).toBe(201);
    expect((await b.req('POST', '/drafts', { story: STORY })).status).toBe(429);
  });
  it('validates input', async () => {
    const r = await new Browser().req('POST', '/drafts', { story: 'too short' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('invalid_input');
  });
});

describe('account', () => {
  it('exports and deletes', async () => {
    const b = new Browser();
    const d = await b.req('POST', '/drafts', { story: STORY });
    await makeReady(d.body.id);
    await b.signIn('del@example.com');
    const p = await b.req('POST', '/me/profile/publish', { draftId: d.body.id, mode: 'link' });
    const ex = await b.req('GET', '/me/export');
    expect(ex.body.account.email).toBe('del@example.com');
    expect(ex.body.consents.length).toBe(2);
    // SM-033: the export includes the account's own audit trail (this export, the publish, the sign-in).
    expect(ex.body.activity.map((a: { action: string }) => a.action)).toEqual(expect.arrayContaining(['user.export']));
    expect(ex.body.activity.length).toBeGreaterThanOrEqual(2);
    // A pending sign-in code and send counter for the address, which deletion must clear (SM-033).
    expect((await b.req('POST', '/auth/otp/request', { email: 'del@example.com' })).status).toBe(200);
    const redis = new Redis(process.env.REDIS_URL!);
    const queues = app.get(QUEUES) as import('../src/infra/queues.js').Queues;
    expect(await redis.exists('otp:del@example.com', 'rl:otp:email:del@example.com')).toBe(2);
    expect((await b.deleteAccount()).status).toBe(200);
    expect(await redis.exists('otp:del@example.com', 'otpdel:del@example.com', 'rl:otp:email:del@example.com')).toBe(0);
    const mails = await queues.email.getJobs(['waiting', 'prioritized', 'delayed', 'active', 'completed']);
    expect(mails.some((j) => j.data.template === 'account-deleted' && j.data.to === 'del@example.com')).toBe(true);
    await redis.quit();
    expect((await b.req('GET', `/public/profiles/${p.body.handle}`)).status).toBe(404);
    expect((await b.req('GET', '/me')).status).toBe(401);
    const rows = await db.select().from(drafts).where(eq(drafts.id, d.body.id));
    expect(rows.length).toBe(0);
  });
});

describe('signed-in hint cookie (SM-034)', () => {
  const hintOf = (r: { cookies: { name: string; value: string; httpOnly?: boolean; maxAge?: number }[] }) => r.cookies.find((c) => c.name === 'sm_signed_in');
  it('is set with the session (readable by scripts, no secret), cleared on sign-out, and restored for older sessions', async () => {
    const email = 'hint@example.com';
    const otp = await app.inject({ method: 'POST', url: '/auth/otp/request', payload: { email }, headers: { ...ORIGIN, 'content-type': 'application/json', 'x-superme-client-ip': '10.34.0.1' } });
    const v = await app.inject({ method: 'POST', url: '/auth/otp/verify', payload: { email, code: otp.json().devCode, acceptTerms: true, ageConfirmed: true }, headers: { ...ORIGIN, 'content-type': 'application/json', 'x-superme-client-ip': '10.34.0.1' } });
    expect(v.statusCode).toBe(200);
    const hint = hintOf(v)!;
    expect(hint).toMatchObject({ value: '1' });
    expect(hint.httpOnly).toBeFalsy();
    expect(hint.maxAge).toBeGreaterThan(0);
    const session = v.cookies.find((c) => c.name === 'sm_session')!;
    expect(session.httpOnly).toBe(true);
    // A session from before the hint existed: the next signed-in request adds it.
    const me = await app.inject({ method: 'GET', url: '/me', headers: { cookie: `sm_session=${session.value}` } });
    expect(me.statusCode).toBe(200);
    expect(hintOf(me)).toMatchObject({ value: '1' });
    const again = await app.inject({ method: 'GET', url: '/me', headers: { cookie: `sm_session=${session.value}; sm_signed_in=1` } });
    expect(hintOf(again)).toBeUndefined(); // not re-sent when present
    // The hint grants nothing on its own.
    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie: 'sm_signed_in=1' } })).statusCode).toBe(401);
    const out = await app.inject({ method: 'POST', url: '/auth/sign-out', headers: { ...ORIGIN, cookie: `sm_session=${session.value}; sm_signed_in=1` } });
    expect(out.statusCode).toBe(200);
    const cleared = hintOf(out)!;
    expect(cleared.value === '' || (cleared.maxAge ?? 1) <= 0 || new Date(String((cleared as { expires?: Date }).expires)).getTime() < Date.now()).toBe(true);
  });
});

describe('API responses are not cacheable by default (SM-017)', () => {
  const cc = async (method: string, url: string, payload?: unknown) => {
    const r = await app.inject({ method: method as 'GET', url, payload: payload as never, headers: { ...ORIGIN, ...(payload ? { 'content-type': 'application/json' } : {}) } });
    return { status: r.statusCode, cc: r.headers['cache-control'] };
  };
  it('errors and private routes say no-store; the public sitemap keeps its own caching', async () => {
    expect(await cc('GET', '/me')).toEqual({ status: 401, cc: 'no-store' });
    expect(await cc('GET', '/drafts/00000000-0000-4000-8000-000000000000')).toMatchObject({ cc: 'no-store' });
    expect(await cc('POST', '/auth/otp/request', { email: 'not-an-email' })).toEqual({ status: 400, cc: 'no-store' });
    expect(await cc('GET', '/public/profiles/no-such-person')).toEqual({ status: 404, cc: 'no-store' });
    expect(await cc('GET', '/health/live')).toMatchObject({ status: 200, cc: 'no-store' });
    const sm = await cc('GET', '/public/sitemap');
    expect(sm.status).toBe(200);
    expect(sm.cc).toBeUndefined();
  });
});

describe('deleting an account needs a fresh email code (SM-019)', () => {
  const alive = async (b: Browser) => (await b.req('GET', '/me')).status === 200;

  it('refuses without a code, with a wrong code, and when signed out', async () => {
    const b = new Browser('10.19.0.1');
    await b.signIn('del-guard@example.com');
    const none = await b.req('DELETE', '/me');
    expect(none.status).toBe(400);
    expect(none.body.error.code).toBe('invalid_input');
    expect((await b.req('DELETE', '/me', { code: '123456' })).body.error.code).toBe('code_expired'); // none requested yet
    const c = await b.req('POST', '/me/delete/code');
    expect(c.status).toBe(200);
    const wrong = String((Number(c.body.devCode) + 1) % 1_000_000).padStart(6, '0');
    const w = await b.req('DELETE', '/me', { code: wrong });
    expect(w.status).toBe(400);
    expect(w.body.error.code).toBe('wrong_code');
    expect(await alive(b)).toBe(true);
    const anon = new Browser('10.19.0.2');
    expect((await anon.req('POST', '/me/delete/code')).status).toBe(401);
    expect((await anon.req('DELETE', '/me', { code: c.body.devCode })).status).toBe(401);
  });

  it('a sign-in code cannot delete, and a deletion code cannot sign in', async () => {
    const b = new Browser('10.19.0.3');
    await b.signIn('del-cross@example.com');
    const signInCode = await b.req('POST', '/auth/otp/request', { email: 'del-cross@example.com' });
    expect(signInCode.status).toBe(200);
    const d = await b.req('DELETE', '/me', { code: signInCode.body.devCode });
    expect(d.status).toBe(400);
    expect(await alive(b)).toBe(true);
    const del = await b.req('POST', '/me/delete/code');
    const other = new Browser('10.19.0.4');
    const v = await other.req('POST', '/auth/otp/verify', { email: 'del-cross@example.com', code: del.body.devCode, acceptTerms: true, ageConfirmed: true });
    expect(v.status).toBe(400);
    expect(other.jar.sm_session).toBeUndefined();
    // The deletion code still works for deletion afterwards, exactly once.
    expect((await b.req('DELETE', '/me', { code: del.body.devCode })).status).toBe(200);
    expect(await alive(b)).toBe(false);
  });

  it('a deletion code is single use and locks after 5 wrong tries', async () => {
    const b = new Browser('10.19.0.5');
    await b.signIn('del-lock@example.com');
    const c = await b.req('POST', '/me/delete/code');
    const wrong = String((Number(c.body.devCode) + 1) % 1_000_000).padStart(6, '0');
    for (let i = 0; i < 5; i++) await b.req('DELETE', '/me', { code: wrong });
    const r = await b.req('DELETE', '/me', { code: c.body.devCode });
    expect(r.status).toBe(400);
    expect(['too_many_attempts', 'code_expired']).toContain(r.body.error.code);
    expect(await alive(b)).toBe(true);
  });
});

describe('profile links and photo (SM-008)', () => {
  const EVIL = 'javascript:fetch("/api/v1/me/export")';
  it('unsafe links and contact values are refused on draft update and profile update', async () => {
    const b = new Browser();
    await b.signIn('links@example.com');
    const d = await b.req('POST', '/drafts', { story: STORY, focus: 'both' });
    await makeReady(d.body.id);
    const content = (await b.req('GET', `/drafts/${d.body.id}`)).body.content;
    const bad = [
      { ...content, social: { ...content.social, website: EVIL } },
      { ...content, featured: [{ type: 'Project', title: 'x', url: 'data:text/html,<script>alert(1)</script>', description: '' }] },
      { ...content, contact: { ...content.contact, email: 'x@y.co?bcc=all@evil.example' } }
    ];
    for (const c of bad) expect((await b.req('PUT', `/drafts/${d.body.id}`, { content: c })).status).toBe(400);
    const p = await b.req('POST', '/me/profile/publish', { draftId: d.body.id, mode: 'link' });
    expect(p.status).toBe(200);
    for (const c of bad) expect((await b.req('PUT', '/me/profile', { content: c })).status).toBe(400);
  });

  it('a client-supplied photo never reaches the published profile', async () => {
    const b = new Browser();
    await b.signIn('photo@example.com');
    const d = await b.req('POST', '/drafts', { story: STORY, focus: 'both' });
    await makeReady(d.body.id);
    const content = (await b.req('GET', `/drafts/${d.body.id}`)).body.content;
    const u = await b.req('PUT', `/drafts/${d.body.id}`, { content: { ...content, photo: 'https://tracker.evil.example/p.gif' } });
    expect(u.status).toBe(200);
    expect(u.body.content.photo).toBe('');
    const p = await b.req('POST', '/me/profile/publish', { draftId: d.body.id, mode: 'link' });
    const pub = await new Browser().req('GET', `/public/profiles/${p.body.handle}`);
    expect(pub.body.content.photo).toBe('');
  });
});

describe('session lifetime and cookie (SM-019)', () => {
  let ipSeq = 0;
  /** Rewrites the timestamps of every session of `email`. */
  const age = async (email: string, set: { created: string; expires: string; lastSeen: string }) => {
    const [u] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    await db.execute(sql`update sessions set created_at = now() + ${set.created}::interval, expires_at = now() + ${set.expires}::interval,
      last_seen_at = now() + ${set.lastSeen}::interval where user_id = ${u!.id}`);
    return u!.id;
  };

  it('a session older than 90 days is refused even though it is active and not yet expired', async () => {
    const b = new Browser(`203.0.113.${++ipSeq}`);
    await b.signIn('old-session@example.com');
    await age('old-session@example.com', { created: '-91 days', expires: '+20 days', lastSeen: '-1 minute' });
    expect((await b.req('GET', '/me')).status).toBe(401);
  });

  it('renewal never extends a session past 90 days from sign-in', async () => {
    const b = new Browser(`203.0.113.${++ipSeq}`);
    await b.signIn('renew-cap@example.com');
    const uid = await age('renew-cap@example.com', { created: '-80 days', expires: '+1 day', lastSeen: '-2 hours' });
    expect((await b.req('GET', '/me')).status).toBe(200);
    const [s] = await db.select().from(sessions).where(eq(sessions.userId, uid));
    const cap = s!.createdAt.getTime() + 90 * 86400_000;
    expect(s!.expiresAt.getTime()).toBeLessThanOrEqual(cap + 1000);
    expect(s!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 9 * 86400_000); // still renewed, up to the cap
  });

  it('with secure cookies the session cookie is __Host- prefixed, and an old-name cookie is swapped without signing out', async () => {
    const legacy = new Browser('203.0.113.90');
    await legacy.signIn('cookie-name@example.com'); // issued as sm_session (COOKIE_SECURE=false)
    process.env.COOKIE_SECURE = 'true';
    resetConfig();
    try {
      const fresh = new Browser('203.0.113.91');
      await fresh.signIn('cookie-name-new@example.com');
      expect(Object.keys(fresh.jar)).toContain('__Host-sm_session');
      expect(fresh.jar.sm_session).toBeUndefined();

      const raw = await app.inject({ method: 'GET', url: '/me', headers: { cookie: `sm_session=${legacy.jar.sm_session}` } });
      expect(raw.statusCode).toBe(200);
      const set = raw.cookies.find((c) => c.name === '__Host-sm_session')!;
      expect(set.value).toBe(legacy.jar.sm_session);
      expect([set.secure, set.httpOnly, set.path, set.domain]).toEqual([true, true, '/', undefined]);
      expect(set.maxAge).toBeLessThanOrEqual(30 * 86400);
      expect(raw.cookies.find((c) => c.name === 'sm_session')?.value).toBe(''); // old name cleared

      expect((await legacy.req('POST', '/auth/sign-out')).status).toBe(200);
      expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie: `__Host-sm_session=${set.value}` } })).statusCode).toBe(401);
    } finally {
      delete process.env.COOKIE_SECURE;
      resetConfig();
    }
  });
});

describe('database integrity (SM-025)', () => {
  let ipSeq = 0;
  const signedIn = async (email: string) => { const b = new Browser(`192.0.2.${++ipSeq}`); await b.signIn(email); return b; };
  const readyDraft = async (b: Browser) => {
    const d = await b.req('POST', '/drafts', { story: STORY, focus: 'both' });
    await makeReady(d.body.id);
    return d.body.id as string;
  };

  it('two simultaneous first publishes by one user give one profile and no 500', async () => {
    const b = await signedIn('double-publish@example.com');
    const [d1, d2] = [await readyDraft(b), await readyDraft(b)];
    const rs = await Promise.all([d1, d2].map((id) => b.req('POST', '/me/profile/publish', { draftId: id, mode: 'link' })));
    for (const r of rs) expect([200, 409], JSON.stringify(r.body)).toContain(r.status);
    const [u] = await db.select({ id: users.id }).from(users).where(eq(users.email, 'double-publish@example.com'));
    const mine = await db.select().from(profiles).where(eq(profiles.userId, u!.id));
    expect(mine).toHaveLength(1);
    expect(await db.select().from(handles).where(eq(handles.profileId, mine[0]!.id))).toHaveLength(1);
  });

  it('two users who draw the same handle at the same moment both publish, under different handles', async () => {
    const [a, b] = [await signedIn('same-handle-a@example.com'), await signedIn('same-handle-b@example.com')];
    const [da, db2] = [await readyDraft(a), await readyDraft(b)];
    let n = 0;
    const rnd = vi.spyOn(Math, 'random').mockImplementation(() => (n++ < 4 ? 0.1 : ((n * 0.0137) % 1)));
    try {
      const rs = await Promise.all([a.req('POST', '/me/profile/publish', { draftId: da, mode: 'link' }), b.req('POST', '/me/profile/publish', { draftId: db2, mode: 'link' })]);
      expect(rs.map((r) => r.status)).toEqual([200, 200]);
      expect(rs[0]!.body.handle).not.toBe(rs[1]!.body.handle);
    } finally { rnd.mockRestore(); }
  });

  it('a published version cannot be changed in place, and a profile cannot point at a missing version', async () => {
    const b = await signedIn('immutable@example.com');
    const p = await b.req('POST', '/me/profile/publish', { draftId: await readyDraft(b), mode: 'link' });
    const [row] = await db.select().from(profiles).where(eq(profiles.handle, p.body.handle));
    const upd = await db.execute(sql`update profile_versions set source = 'tampered' where id = ${row!.publishedVersionId}`).then(() => null, (e: { cause?: { code?: string } }) => e.cause?.code ?? 'error');
    expect(upd).toBe('23001');
    const [v] = await db.select().from(profileVersions).where(eq(profileVersions.id, row!.publishedVersionId!));
    expect(v!.source).toBe('draft');
    const fk = await db.execute(sql`update profiles set published_version_id = gen_random_uuid() where id = ${row!.id}`).then(() => null, (e: { cause?: { code?: string } }) => e.cause?.code ?? 'error');
    expect(fk).toBe('23503');
    expect((await b.deleteAccount()).status).toBe(200); // versions still go with their profile
  });

  it('an expired draft cannot be published', async () => {
    const b = await signedIn('expired-draft@example.com');
    const id = await readyDraft(b);
    await db.update(drafts).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(drafts.id, id));
    expect((await b.req('POST', '/me/profile/publish', { draftId: id, mode: 'link' })).status).toBe(404);
  });
});

describe('audit trail (SM-042)', () => {
  const HEADLINE = 'Secret-ish headline text 7f3a';
  const rowsFor = async (actor: string) => db.select().from(auditLog).where(eq(auditLog.actorUserId, actor));

  it('each security-relevant action leaves exactly one audit row, with field names but no personal content', async () => {
    const email = 'audited@example.com';
    const b = new Browser('198.18.0.10');
    const signedIn = await b.signIn(email);
    const uid = signedIn.user.id as string;
    const d = await b.req('POST', '/drafts', { story: STORY, focus: 'both' });
    await makeReady(d.body.id);
    expect((await b.req('POST', '/me/profile/publish', { draftId: d.body.id, mode: 'link' })).status).toBe(200);
    const me = (await b.req('GET', '/me')).body.profile;
    expect((await b.req('PUT', '/me/profile', { content: { ...me.content, headline: HEADLINE }, visibility: { ...me.visibility, email: false } })).status).toBe(200);
    expect((await b.req('PUT', '/me/profile/mode', { mode: 'private' })).status).toBe(200);
    expect((await b.req('POST', '/me/profile/cover/shuffle')).status).toBe(200);
    expect((await b.req('GET', '/me/export')).status).toBe(200);
    const other = new Browser('198.18.0.11');
    await other.signIn(email);
    expect((await other.req('POST', '/auth/sign-out-everywhere')).status).toBe(200);
    const again = new Browser('198.18.0.12');
    await again.signIn(email);
    expect((await again.req('POST', '/auth/sign-out')).status).toBe(200);

    const rows = await rowsFor(uid);
    const count = (a: string) => rows.filter((r) => r.action === a).length;
    for (const a of ['profile.publish', 'profile.update', 'profile.mode', 'profile.cover', 'user.export', 'session.revoke_all', 'session.revoke']) expect(count(a), a).toBe(1);
    expect(rows.find((r) => r.action === 'profile.update')!.meta).toEqual({ fields: ['headline', 'visibility'] });
    expect(rows.find((r) => r.action === 'session.revoke_all')!.meta).toEqual({ sessions: 2 });
    const all = JSON.stringify(rows.map((r) => [r.subject, r.meta]));
    for (const secret of [HEADLINE, email, 'Clara', 'Prague']) expect(all, secret).not.toContain(secret);
  });

  it('the last wrong code try is recorded once as a lockout, without the address', async () => {
    const email = 'lockout-audit@example.com';
    const b = new Browser('198.18.0.20');
    const r = await b.req('POST', '/auth/otp/request', { email });
    const wrong = r.body.devCode === '111111' ? '222222' : '111111';
    for (let i = 0; i < 6; i++) await b.req('POST', '/auth/otp/verify', { email, code: wrong, acceptTerms: true, ageConfirmed: true });
    const rows = await db.select().from(auditLog).where(eq(auditLog.action, 'otp.lockout'));
    const mine = rows.filter((x) => x.ip === '198.18.0.20');
    expect(mine).toHaveLength(1);
    expect(mine[0]!.subject).toMatch(/^email:[0-9a-f]{24}$/);
    expect(JSON.stringify(mine[0])).not.toContain(email);
  });

  it('if the audit row cannot be written, the change itself is rolled back', async () => {
    const b = new Browser('198.18.0.30');
    await b.signIn('audit-rollback@example.com');
    const d = await b.req('POST', '/drafts', { story: STORY, focus: 'both' });
    await makeReady(d.body.id);
    await b.req('POST', '/me/profile/publish', { draftId: d.body.id, mode: 'link' });
    await db.execute(sql`alter table audit_log add constraint audit_test_block check (action <> 'profile.mode') not valid`);
    try {
      const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
      const r = await b.req('PUT', '/me/profile/mode', { mode: 'private' });
      quiet.mockRestore();
      expect(r.status).toBe(500);
      expect((await b.req('GET', '/me')).body.profile.mode).toBe('link');
    } finally {
      await db.execute(sql`alter table audit_log drop constraint audit_test_block`);
    }
  });
});

describe('request correlation id (SM-031)', () => {
  const ID = /^[A-Za-z0-9-]{8,64}$/;
  it('every response carries an id; a well-formed incoming one is kept, anything else replaced', async () => {
    const a = await app.inject({ method: 'GET', url: '/health' });
    expect(a.headers['x-request-id']).toMatch(ID);
    const b = await app.inject({ method: 'GET', url: '/health' });
    expect(b.headers['x-request-id']).not.toBe(a.headers['x-request-id']);
    const kept = await app.inject({ method: 'GET', url: '/health', headers: { 'x-request-id': 'web-0123456789abcdef' } });
    expect(kept.headers['x-request-id']).toBe('web-0123456789abcdef');
    for (const bad of ['short', 'has space in it ok', '<script>alert(1)</script>', 'x'.repeat(200), 'a b-0123456789']) {
      const r = await app.inject({ method: 'GET', url: '/health', headers: { 'x-request-id': bad } });
      expect(r.headers['x-request-id']).toMatch(ID);
      expect(r.headers['x-request-id']).not.toBe(bad);
    }
    // Error responses carry it too, so a user-reported failure can be found in the logs.
    const err = await app.inject({ method: 'GET', url: '/no-such-route' });
    expect(err.statusCode).toBe(404);
    expect(err.headers['x-request-id']).toMatch(ID);
  });

  it('a job queued by a request carries that request’s id, and no other', async () => {
    const queues = app.get(QUEUES) as import('../src/infra/queues.js').Queues;
    const r = await app.inject({
      method: 'POST', url: '/drafts', payload: { story: STORY, focus: 'both' },
      headers: { ...ORIGIN, 'content-type': 'application/json', 'x-superme-client-ip': '192.0.2.131', 'x-request-id': 'corr-draft-0001' }
    });
    expect(r.statusCode).toBe(201);
    const jobs = await queues.drafts.getJobs(['waiting', 'prioritized', 'delayed', 'active', 'completed', 'failed']);
    const mine = jobs.find((j) => j.data.draftId === JSON.parse(r.body).id);
    expect(mine?.data.rid).toBe('corr-draft-0001');
    // Outside a request (worker schedulers, scripts) nothing is stamped.
    const j = await queues.drafts.add('generate', { draftId: '00000000-0000-0000-0000-000000000000', kind: 'generate' });
    expect(j.data.rid).toBeUndefined();
    await j.remove();
  });
});

describe('sign-in email on the profile is opt-in (SM-009)', () => {
  const NO_EMAIL_STORY = 'Hi, I’m Tomas Berg, a ceramicist in Oslo. I run a small studio making tableware and teach evening classes. Outside work I sail and grow tomatoes. Open to commissions and collaborations.';
  const publishWith = async (email: string, ip: string, extra: Record<string, unknown>) => {
    const b = new Browser(ip);
    const d = await b.req('POST', '/drafts', { story: NO_EMAIL_STORY, focus: 'both' });
    await makeReady(d.body.id);
    await b.signIn(email);
    const p = await b.req('POST', '/me/profile/publish', { draftId: d.body.id, mode: 'indexed', ...extra });
    expect(p.status).toBe(200);
    const row = (await db.select().from(profiles).where(eq(profiles.handle, p.body.handle)))[0]!;
    const pub = await b.req('GET', `/public/profiles/${p.body.handle}`);
    return { stored: row.content.contact.email, shown: pub.body.content.contact.email };
  };

  it('a draft with no email publishes with no email unless the user asks', async () => {
    const r = await publishWith('optin-no@example.com', '192.0.2.141', {});
    expect(r.stored).toBe('');
    expect(r.shown).toBe('');
    const f = await publishWith('optin-false@example.com', '192.0.2.142', { showAccountEmail: false });
    expect(f.stored).toBe('');
  });

  it('opting in shows the sign-in email', async () => {
    const r = await publishWith('optin-yes@example.com', '192.0.2.143', { showAccountEmail: true });
    expect(r.stored).toBe('optin-yes@example.com');
    expect(r.shown).toBe('optin-yes@example.com');
  });

  it('an email the user wrote is kept, and opting in does not replace it', async () => {
    const b = new Browser('192.0.2.144');
    const d = await b.req('POST', '/drafts', { story: STORY, focus: 'both' });
    await makeReady(d.body.id);
    await b.signIn('optin-own@example.com');
    const p = await b.req('POST', '/me/profile/publish', { draftId: d.body.id, mode: 'link', showAccountEmail: true });
    const row = (await db.select().from(profiles).where(eq(profiles.handle, p.body.handle)))[0]!;
    expect(row.content.contact.email).toBe('clara@example.com');
  });
});

describe('draft lifecycle (SM-026)', () => {
  const DAY = 86400_000;
  const expiryOf = async (id: string) => (await db.select().from(drafts).where(eq(drafts.id, id)))[0]!.expiresAt.getTime();
  const near = (t: number, days: number) => expect(Math.abs(t - (Date.now() + days * DAY))).toBeLessThan(60_000);

  it('claiming at sign-in keeps the draft 30 days; a draft started while signed in gets 30 days too', async () => {
    const b = new Browser('192.0.2.151');
    const d = await b.req('POST', '/drafts', { story: STORY, focus: 'both' });
    near(await expiryOf(d.body.id), 7);
    await b.signIn('lifecycle-claim@example.com');
    near(await expiryOf(d.body.id), 30);
    const own = await b.req('POST', '/drafts', { story: STORY, focus: 'both' });
    near(await expiryOf(own.body.id), 30);
  });

  it('two accounts signing in at the same moment with the same anonymous cookie: exactly one gets the draft', async () => {
    const a = new Browser('192.0.2.161');
    const d = await a.req('POST', '/drafts', { story: STORY, focus: 'both' });
    await makeReady(d.body.id);
    const b = new Browser('192.0.2.162');
    b.jar.sm_anon = a.jar.sm_anon!; // the same browser cookie, e.g. copied off a shared device
    const codes = await Promise.all([
      a.req('POST', '/auth/otp/request', { email: 'claim-race-a@example.com' }),
      b.req('POST', '/auth/otp/request', { email: 'claim-race-b@example.com' })
    ]);
    const vs = await Promise.all([
      a.req('POST', '/auth/otp/verify', { email: 'claim-race-a@example.com', code: codes[0].body.devCode, acceptTerms: true, ageConfirmed: true }),
      b.req('POST', '/auth/otp/verify', { email: 'claim-race-b@example.com', code: codes[1].body.devCode, acceptTerms: true, ageConfirmed: true })
    ]);
    expect(vs.map((v) => v.status)).toEqual([200, 200]);
    const row = (await db.select().from(drafts).where(eq(drafts.id, d.body.id)))[0]!;
    const owners = await db.select({ id: users.id }).from(users).where(sql`${users.email} in ('claim-race-a@example.com', 'claim-race-b@example.com')`);
    expect(owners.map((o) => o.id)).toContain(row.userId);
    const seen = await Promise.all([a.req('GET', `/drafts/${d.body.id}`), b.req('GET', `/drafts/${d.body.id}`)]);
    expect(seen.map((s) => s.status).sort()).toEqual([200, 404]); // the other account cannot open it
  });

  it('an expired anonymous draft cannot be claimed', async () => {
    const b = new Browser('192.0.2.152');
    const d = await b.req('POST', '/drafts', { story: STORY, focus: 'both' });
    await db.update(drafts).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(drafts.id, d.body.id));
    await b.signIn('lifecycle-expired@example.com');
    const row = (await db.select().from(drafts).where(eq(drafts.id, d.body.id)))[0]!;
    expect(row.userId).toBeNull();
  });

  it('a repeated generate job does not overwrite a ready draft the person has edited', async () => {
    const b = new Browser('192.0.2.153');
    const d = await b.req('POST', '/drafts', { story: STORY, focus: 'both' });
    await makeReady(d.body.id);
    const ready = await b.req('GET', `/drafts/${d.body.id}`);
    const edited = { ...ready.body.content, headline: 'Edited by hand' };
    expect((await b.req('PUT', `/drafts/${d.body.id}`, { content: edited })).status).toBe(200);
    const again = await runDraft(db, ai, { data: { draftId: d.body.id, kind: 'generate' }, attemptsMade: 0, opts: { attempts: 2 } });
    expect(again).toBe('duplicate');
    expect((await b.req('GET', `/drafts/${d.body.id}`)).body.content.headline).toBe('Edited by hand');
  });

  it('a re-delivered refine job does not apply its instruction twice; a retry after failure still runs', async () => {
    const queues = app.get(QUEUES) as import('../src/infra/queues.js').Queues;
    const b = new Browser('192.0.2.154');
    const d = await b.req('POST', '/drafts', { story: STORY, focus: 'both' });
    await makeReady(d.body.id);
    expect((await b.req('POST', `/drafts/${d.body.id}/refine`, { instruction: 'Make the headline shorter' })).status).toBe(201);
    const jobs = await queues.drafts.getJobs(['waiting', 'prioritized', 'delayed']);
    const job = jobs.find((j) => j.data.draftId === d.body.id && j.data.kind === 'refine')!;
    expect(job.data.queuedAt).toBeTruthy();
    expect(job.id).toMatch(new RegExp(`^refine-${d.body.id}-\\d+$`));
    const spy = vi.spyOn(ai, 'refine');
    const run = () => runDraft(db, ai, { data: job.data, attemptsMade: 0, opts: { attempts: 2 } });
    expect(await run()).toBe('ok');
    expect(await run()).toBe('duplicate');
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    // A failed attempt puts the draft back in the queue; the retry must run, not be taken for a duplicate.
    expect((await b.req('POST', `/drafts/${d.body.id}/refine`, { instruction: 'Add that I speak Czech' })).status).toBe(201);
    const j2 = (await queues.drafts.getJobs(['waiting', 'prioritized', 'delayed'])).find((j) => j.data.draftId === d.body.id && j.data.instruction === 'Add that I speak Czech')!;
    const failing = vi.spyOn(ai, 'refine').mockRejectedValueOnce(new Error('model overloaded'));
    await expect(runDraft(db, ai, { data: j2.data, attemptsMade: 0, opts: { attempts: 2 } })).rejects.toThrow('model overloaded');
    expect(await runDraft(db, ai, { data: j2.data, attemptsMade: 1, opts: { attempts: 2 } })).toBe('ok');
    expect(failing).toHaveBeenCalledTimes(2);
    failing.mockRestore();
    await queues.drafts.obliterate({ force: true });
  });

  it('the sweeper rescues drafts stuck queued or generating, and leaves recent ones alone', async () => {
    const b = new Browser('192.0.2.155');
    const mk = async () => (await b.req('POST', '/drafts', { story: STORY, focus: 'both' })).body.id as string;
    const [lost, stuckRefine, recent] = [await mk(), await mk(), await mk()];
    await makeReady(stuckRefine);
    const before = (await db.select().from(drafts).where(eq(drafts.id, stuckRefine)))[0]!.content;
    const old = new Date(Date.now() - STUCK_DRAFT_MS - 60_000);
    // `lost`: queued since creation, its job gone. Left with the insert's microsecond timestamp on purpose.
    await db.execute(sql`update drafts set updated_at = ${old.toISOString()}::timestamptz - interval '123 microseconds' where id = ${lost}`);
    await db.update(drafts).set({ status: 'generating', updatedAt: old }).where(eq(drafts.id, stuckRefine));
    expect(await sweepStuckDrafts(db)).toBeGreaterThanOrEqual(2);
    const get = async (id: string) => (await db.select().from(drafts).where(eq(drafts.id, id)))[0]!;
    const l = await get(lost);
    expect(l.status).toBe('ready');
    expect(l.content?.name).toBeTruthy();
    expect(l.model).toBe('local-rules-fallback');
    const r = await get(stuckRefine);
    expect(r.status).toBe('ready');
    expect(r.error).toMatch(/couldn’t apply/);
    expect(r.content).toEqual(before);
    expect((await get(recent)).status).toBe('queued');
  });

  it('cleanup deletes expired rows in batches, keeps live ones, and skips a row being claimed', async () => {
    const owner = (await db.select({ id: users.id }).from(users).limit(1))[0]!.id;
    await db.execute(sql`insert into drafts (story, focus, user_id, expires_at)
      select 'expired ' || g, 'both', ${owner}, now() - interval '1 day' from generate_series(1, 1203) g`);
    const live = (await db.insert(drafts).values({ story: 'live', focus: 'both', userId: owner, expiresAt: new Date(Date.now() + DAY) }).returning())[0]!;
    const held = (await db.insert(drafts).values({ story: 'held', focus: 'both', userId: owner, expiresAt: new Date(Date.now() - DAY) }).returning())[0]!;
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query('select id from drafts where id = $1 for update', [held.id]);
      const r = await deleteExpired(db, new Date(), 500);
      expect(r.drafts).toBeGreaterThanOrEqual(1203);
      await c.query('commit');
    } finally { c.release(); }
    const left = await db.execute(sql`select count(*)::int as n from drafts where story like 'expired %'`);
    expect(left.rows[0]).toEqual({ n: 0 });
    expect((await db.select().from(drafts).where(eq(drafts.id, live.id))).length).toBe(1);
    expect((await db.select().from(drafts).where(eq(drafts.id, held.id))).length).toBe(1);
    expect((await deleteExpired(db)).drafts).toBeGreaterThanOrEqual(1); // picked up on the next run
    expect((await db.select().from(drafts).where(eq(drafts.id, held.id))).length).toBe(0);
  });
});
