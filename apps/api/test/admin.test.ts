import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { and, auditLog, createDb, eq, purgeOutbox, sessions, sql, users } from '@superme/db';
import { Redis } from 'ioredis';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://superme:superme@localhost:5432/superme_test';
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: TEST_DB, REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15',
  COOKIE_SECRET: 'test-secret-test-secret-test-secret-123', DEV_EXPOSE_OTP: 'true', APP_ORIGIN: 'http://localhost:3000',
  ANTHROPIC_API_KEY: '', TURNSTILE_SECRET: '', EMAIL_TRANSPORT: 'console'
});

const { createApp } = await import('../src/app.js');
const { AiGateway } = await import('../src/ai/ai-gateway.js');
const { runDraft } = await import('../src/jobs/drafts.js');
const { setAdminRole, listAdmins } = await import('../src/admin/admin-role.js');
const { likeContains } = await import('../src/admin/admin.service.js');

let app: NestFastifyApplication;
const { db, pool } = createDb(TEST_DB, 2);
const ai = new AiGateway({ apiKey: '', model: '', timeoutMs: 0 });
const ORIGIN = { origin: 'http://localhost:3000' };
const STORY = 'Hi, I’m Mira Patel, a ceramic artist in Pune. I run a small studio called Clayworks and teach weekend wheel-throwing classes. I love monsoon hikes. Reach me at mira@example.com.';
let ipN = 0;

class Browser {
  jar: Record<string, string> = {};
  private readonly ip = `10.9.${Math.floor(++ipN / 250)}.${(ipN % 250) + 1}`;
  async req(method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) {
    const r = await app.inject({
      method: method as 'GET', url, payload: payload as never,
      headers: { ...ORIGIN, ...(payload ? { 'content-type': 'application/json' } : {}), 'x-superme-client-ip': this.ip, cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '), ...headers }
    });
    for (const c of r.cookies) { if (c.value && (!c.maxAge || c.maxAge > 0) && !(c.expires && new Date(c.expires) < new Date())) this.jar[c.name] = c.value; else delete this.jar[c.name]; }
    return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null, headers: r.headers };
  }
  async signIn(email: string) {
    const r = await this.req('POST', '/auth/otp/request', { email });
    expect(r.status).toBe(200);
    const v = await this.req('POST', '/auth/otp/verify', { email, code: r.body.devCode, acceptTerms: true, ageConfirmed: true });
    expect(v.status).toBe(200);
    return v.body;
  }
  /** Signs in and publishes a profile from a generated draft. Returns the handle. */
  async publish(email: string, mode: 'private' | 'link' | 'indexed') {
    const d = await this.req('POST', '/drafts', { story: STORY, focus: 'both' });
    expect(d.status).toBe(201);
    await runDraft(db, ai, { data: { draftId: d.body.id, kind: 'generate' }, attemptsMade: 0, opts: { attempts: 2 } });
    await this.signIn(email);
    const p = await this.req('POST', '/me/profile/publish', { draftId: d.body.id, mode });
    expect(p.status).toBe(200);
    return p.body.handle as string;
  }
}

const userId = async (email: string) => (await db.select({ id: users.id }).from(users).where(eq(users.email, email)))[0]!.id;
const audits = (action: string, subject?: string) => db.select().from(auditLog)
  .where(subject ? and(eq(auditLog.action, action), eq(auditLog.subject, subject)) : eq(auditLog.action, action));

let admin: Browser;
let adminId: string;

beforeAll(async () => {
  const api = path.resolve(import.meta.dirname, '..');
  execFileSync('psql', [TEST_DB, '-q', '-c', 'drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;'], { stdio: 'ignore' });
  execFileSync('node', [path.resolve(api, '../../packages/db/dist/migrate.js')], { env: { ...process.env, DATABASE_URL: TEST_DB }, stdio: 'ignore' });
  await new Redis(process.env.REDIS_URL!).flushdb();
  app = await createApp();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  admin = new Browser();
  await admin.signIn('owner@example.com');
  adminId = await userId('owner@example.com');
});
afterAll(async () => { await app?.close(); await pool.end(); });

const ROUTES: [string, string, unknown?][] = [
  ['GET', '/admin/stats'], ['GET', '/admin/users'], ['GET', '/admin/users/00000000-0000-4000-8000-000000000000'],
  ['PUT', '/admin/users/00000000-0000-4000-8000-000000000000/status', { status: 'suspended', reason: 'test' }],
  ['POST', '/admin/users/00000000-0000-4000-8000-000000000000/sign-out']
];

describe('admin access control', () => {
  it('signed out: 401 on every admin route', async () => {
    const b = new Browser();
    for (const [m, u, body] of ROUTES) expect((await b.req(m, u, body)).status, `${m} ${u}`).toBe(401);
  });

  it('signed in without the role: 403 on every admin route; /me does not expose a role', async () => {
    const b = new Browser();
    await b.signIn('regular@example.com');
    for (const [m, u, body] of ROUTES) {
      const r = await b.req(m, u, body);
      expect(r.status, `${m} ${u}`).toBe(403);
      expect(r.body.error.code).toBe('forbidden');
    }
    expect(Object.keys((await b.req('GET', '/me')).body.user).sort()).toEqual(['email', 'id']);
  });

  it('the role is granted only from the server, for an existing active account, and audited', async () => {
    expect(await setAdminRole(db, 'nobody@example.com', true)).toEqual({ ok: false, reason: 'no_account' });
    expect(await setAdminRole(db, 'OWNER@example.com', true)).toEqual({ ok: true, changed: true });
    expect(await setAdminRole(db, 'owner@example.com', true)).toEqual({ ok: true, changed: false });
    expect((await audits('admin.grant', adminId)).length).toBe(1);
    expect((await listAdmins(db)).map((a) => a.email)).toEqual(['owner@example.com']);
    // The API itself has no way to grant the role: the status body is strict and only takes active/suspended.
    const r = await admin.req('PUT', `/admin/users/${await userId('regular@example.com')}/status`, { status: 'active', reason: 'x', role: 'admin' });
    expect(r.status).toBe(400);
  });

  it('admin: 200, never cached, and every view is audited', async () => {
    const r = await admin.req('GET', '/admin/stats');
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.users.admins).toBe(1);
    expect(r.body.signups.perDay).toHaveLength(14);
    const v = await db.select().from(auditLog).where(and(eq(auditLog.action, 'admin.view'), eq(auditLog.actorUserId, adminId)));
    expect(v.some((x) => (x.meta as { page: string }).page === 'stats')).toBe(true);
  });

  it('an admin sign-in older than 12 hours must sign in again', async () => {
    await db.update(sessions).set({ createdAt: sql`now() - interval '13 hours'` }).where(eq(sessions.userId, adminId));
    const r = await admin.req('GET', '/admin/stats');
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('reauth');
    expect((await admin.req('GET', '/me')).status).toBe(200); // the normal session still works
    await admin.signIn('owner@example.com');
    expect((await admin.req('GET', '/admin/stats')).status).toBe(200);
  });

  it('cross-site requests are blocked like every other state change', async () => {
    const r = await admin.req('PUT', `/admin/users/${await userId('regular@example.com')}/status`, { status: 'suspended', reason: 'csrf test' }, { origin: 'https://evil.example' });
    expect(r.status).toBe(403);
    expect((await db.select({ s: users.status }).from(users).where(eq(users.email, 'regular@example.com')))[0]!.s).toBe('active');
  });
});

describe('admin user list', () => {
  it('pages newest first without gaps or repeats; bad cursors are rejected', async () => {
    const base = Date.now() - 86400_000;
    await db.insert(users).values(Array.from({ length: 30 }, (_, i) => ({ email: `bulk${i}@example.com`, createdAt: new Date(base + i * 1000) })));
    const seen: string[] = [];
    let next: string | null = null;
    do {
      const r = await admin.req('GET', `/admin/users${next ? `?cursor=${next}` : ''}`);
      expect(r.status).toBe(200);
      seen.push(...r.body.users.map((u: { email: string }) => u.email));
      next = r.body.next;
    } while (next);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBe(32); // 30 bulk + owner + regular
    expect(seen.indexOf('bulk29@example.com')).toBeLessThan(seen.indexOf('bulk0@example.com'));
    expect((await admin.req('GET', '/admin/users?cursor=not-a-cursor')).status).toBe(400);
    expect((await admin.req('GET', '/admin/users?bogus=1')).status).toBe(400);
  });

  it('search matches part of the email as literal text (no wildcards)', async () => {
    await db.insert(users).values([{ email: 'a_b@example.com' }, { email: 'axb@example.com' }]);
    const r = await admin.req('GET', '/admin/users?q=a_b');
    expect(r.body.users.map((u: { email: string }) => u.email)).toEqual(['a_b@example.com']);
    expect((await admin.req('GET', '/admin/users?q=%25')).body.users).toEqual([]);
    expect(likeContains('50%_\\')).toBe('%50\\%\\_\\\\%');
    const v = (await audits('admin.view')).filter((x) => (x.meta as { search?: boolean }).search);
    expect(JSON.stringify(v)).not.toContain('a_b'); // the search text isn't stored
  });
});

describe('admin user detail and actions', () => {
  let target: Browser;
  let targetId: string;
  let handle: string;

  it('shows metadata only: no profile content, even for a private profile', async () => {
    target = new Browser();
    handle = await target.publish('mira@example.com', 'private');
    targetId = await userId('mira@example.com');
    const r = await admin.req('GET', `/admin/users/${targetId}`);
    expect(r.status).toBe(200);
    expect(r.body.profile).toMatchObject({ handle, mode: 'private', published: true, versions: 1, publicPath: null });
    const text = JSON.stringify(r.body);
    for (const s of ['Clayworks', 'ceramic', 'Mira Patel', 'monsoon']) expect(text).not.toContain(s);
    expect(r.body).not.toHaveProperty('profile.content');
    expect(r.body.sessions.active).toBe(1);
    expect(r.body.consents.length).toBeGreaterThan(0);
    expect((await audits('admin.view', targetId)).length).toBe(1);
    expect((await admin.req('GET', '/admin/users/not-a-uuid')).status).toBe(404);
    expect((await admin.req('GET', '/admin/users/00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });

  it('gives a public link only when a visitor could open the profile', async () => {
    expect((await target.req('PUT', '/me/profile/mode', { mode: 'indexed' })).status).toBe(200);
    expect((await admin.req('GET', `/admin/users/${targetId}`)).body.profile.publicPath).toBe(`/${handle}`);
  });

  it('suspend needs a reason; it signs the account out, hides the profile at once and queues a purge', async () => {
    expect((await admin.req('PUT', `/admin/users/${targetId}/status`, { status: 'suspended' })).status).toBe(400);
    expect((await new Browser().req('GET', `/public/profiles/${handle}`)).status).toBe(200);
    await db.delete(purgeOutbox);
    const r = await admin.req('PUT', `/admin/users/${targetId}/status`, { status: 'suspended', reason: 'Spam report #12' });
    expect(r.status).toBe(200);
    expect(r.body.user.status).toBe('suspended');
    expect(r.body.sessions.active).toBe(0);
    expect(r.body.profile.publicPath).toBeNull();
    expect((await target.req('GET', '/me')).status).toBe(401);
    expect((await new Browser().req('GET', `/public/profiles/${handle}`)).status).toBe(404);
    expect((await new Browser().req('GET', `/public/profiles/${handle}/meta`)).status).toBe(404);
    expect((await db.select().from(purgeOutbox)).some((p) => p.handles.includes(handle))).toBe(true);
    const a = await audits('admin.suspend', targetId);
    expect(a).toHaveLength(1);
    expect(a[0]!.actorUserId).toBe(adminId);
    expect(a[0]!.meta).toEqual({ reason: 'Spam report #12', sessionsEnded: 1 });
    expect(r.body.activity.some((x: { action: string; byAdmin: boolean }) => x.action === 'admin.suspend' && x.byAdmin)).toBe(true);
    // A repeat is a no-op, not a second audit row.
    await admin.req('PUT', `/admin/users/${targetId}/status`, { status: 'suspended', reason: 'again' });
    expect(await audits('admin.suspend', targetId)).toHaveLength(1);
  });

  it('restore brings the profile back and purges again', async () => {
    await db.delete(purgeOutbox);
    const r = await admin.req('PUT', `/admin/users/${targetId}/status`, { status: 'active', reason: 'Report was wrong' });
    expect(r.status).toBe(200);
    expect(r.body.user.status).toBe('active');
    expect((await new Browser().req('GET', `/public/profiles/${handle}`)).status).toBe(200);
    expect((await db.select().from(purgeOutbox)).some((p) => p.handles.includes(handle))).toBe(true);
    expect(await audits('admin.unsuspend', targetId)).toHaveLength(1);
  });

  it('sign out everywhere ends the sessions but keeps the account active', async () => {
    await target.signIn('mira@example.com');
    expect((await target.req('GET', '/me')).status).toBe(200);
    const r = await admin.req('POST', `/admin/users/${targetId}/sign-out`);
    expect(r.status).toBe(200);
    expect(r.body.ended).toBe(1);
    expect((await target.req('GET', '/me')).status).toBe(401);
    expect((await new Browser().req('GET', `/public/profiles/${handle}`)).status).toBe(200);
    expect(await audits('admin.sessions_revoke', targetId)).toHaveLength(1);
  });

  it('refuses to act on yourself, on another admin or on a deleted account', async () => {
    const self = await admin.req('PUT', `/admin/users/${adminId}/status`, { status: 'suspended', reason: 'oops' });
    expect(self.status).toBe(409);
    expect(self.body.error.code).toBe('self');
    const other = new Browser();
    await other.signIn('second-admin@example.com');
    await setAdminRole(db, 'second-admin@example.com', true);
    const otherId = await userId('second-admin@example.com');
    expect((await admin.req('PUT', `/admin/users/${otherId}/status`, { status: 'suspended', reason: 'admin war' })).body.error.code).toBe('is_admin');
    expect((await admin.req('POST', `/admin/users/${otherId}/sign-out`)).body.error.code).toBe('is_admin');
    const gone = new Browser();
    await gone.signIn('leaving@example.com');
    const c = await gone.req('POST', '/me/delete/code');
    expect((await gone.req('DELETE', '/me', { code: c.body.devCode })).status).toBe(200);
    const goneId = (await db.select({ id: users.id }).from(users).where(eq(users.status, 'deleted')))[0]!.id;
    expect((await admin.req('PUT', `/admin/users/${goneId}/status`, { status: 'active', reason: 'undo' })).body.error.code).toBe('deleted');
  });

  it('revoking the role on the server ends admin access on the next request', async () => {
    expect((await admin.req('GET', '/admin/stats')).status).toBe(200);
    expect(await setAdminRole(db, 'owner@example.com', false)).toEqual({ ok: true, changed: true });
    expect((await admin.req('GET', '/admin/stats')).status).toBe(403);
    expect(await audits('admin.revoke', adminId)).toHaveLength(1);
  });
});
