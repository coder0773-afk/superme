/**
 * SM-002 regression: cache purges are recorded in the same transaction as the profile change and carried out
 * by the worker's drain until they succeed. Runs against the test Postgres and Redis (same setup as api.test.ts).
 */
import 'reflect-metadata';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createDb, purgeOutbox, sql } from '@superme/db';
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
const { drainPurgeOutbox, recordPurge, backoffSeconds, STUCK_AFTER } = await import('../src/jobs/purge.js');
const { QUEUES } = await import('../src/infra/tokens.js');

let app: NestFastifyApplication;
const { db, pool } = createDb(TEST_DB, 4);
const ai = new AiGateway({ apiKey: '', model: '', timeoutMs: 0 });
const STORY = 'Hi, I’m Clara Novak, a product designer in Prague. I design banking apps at Finlo and love pottery and trail running.';

class Browser {
  jar: Record<string, string> = {};
  async req(method: string, url: string, payload?: unknown) {
    const r = await app.inject({
      method: method as 'GET', url, payload: payload as never,
      headers: { origin: 'http://localhost:3000', ...(payload ? { 'content-type': 'application/json' } : {}), cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; ') }
    });
    for (const c of r.cookies) { if (c.value && (!c.maxAge || c.maxAge > 0)) this.jar[c.name] = c.value; else delete this.jar[c.name]; }
    return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
  }
}

/** A signed-in browser with a published profile. */
async function publishedProfile(email: string) {
  const b = new Browser();
  const d = await b.req('POST', '/drafts', { story: STORY, focus: 'both' });
  await runDraft(db, ai, { data: { draftId: d.body.id, kind: 'generate' }, attemptsMade: 0, opts: { attempts: 2 } });
  const otp = await b.req('POST', '/auth/otp/request', { email });
  await b.req('POST', '/auth/otp/verify', { email, code: otp.body.devCode, acceptTerms: true, ageConfirmed: true });
  const p = await b.req('POST', '/me/profile/publish', { draftId: d.body.id, mode: 'link' });
  expect(p.status).toBe(200);
  return { b, handle: p.body.handle as string };
}

const rowsFor = async (handle: string) =>
  (await db.select().from(purgeOutbox)).filter((r) => r.handles.includes(handle));
const makeAllDue = () => db.execute(sql`update purge_outbox set next_attempt_at = now()`);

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
beforeEach(async () => { await db.delete(purgeOutbox); });

describe('purge outbox: recording (SM-002)', () => {
  it('every visible change records a purge for its handle: publish, edit, mode, cover, delete', async () => {
    const { b, handle } = await publishedProfile('outbox-all@example.com');
    expect(await rowsFor(handle)).toHaveLength(1); // publish
    const me = await b.req('GET', '/me');
    await b.req('PUT', '/me/profile', { visibility: { ...me.body.profile.visibility, email: false } });
    await b.req('PUT', '/me/profile/mode', { mode: 'private' });
    await b.req('POST', '/me/profile/cover/shuffle');
    expect(await rowsFor(handle)).toHaveLength(4);
    const mode = (await rowsFor(handle)).filter((r) => r.sitemap);
    expect(mode.length).toBeGreaterThanOrEqual(2); // publish and mode change also refresh the sitemap
    const code = (await b.req('POST', '/me/delete/code')).body.devCode; // SM-019
    expect((await b.req('DELETE', '/me', { code })).status).toBe(200);
    expect(await rowsFor(handle)).toHaveLength(5);
  });

  it('a Redis failure after commit does not fail the request, and the purge is not lost', async () => {
    const { b, handle } = await publishedProfile('outbox-redis@example.com');
    await db.delete(purgeOutbox);
    const queues = app.get(QUEUES) as { revalidate: { add: (...a: unknown[]) => Promise<unknown> } };
    const add = vi.spyOn(queues.revalidate, 'add').mockRejectedValue(new Error('Connection is closed.'));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await b.req('PUT', '/me/profile/mode', { mode: 'private' });
    add.mockRestore(); quiet.mockRestore();
    expect(r.status).toBe(200);
    expect(r.body.mode).toBe('private');
    expect(await rowsFor(handle)).toHaveLength(1);
  });

  it('the purge row commits or rolls back with the change', async () => {
    await expect(db.transaction(async (tx) => {
      await recordPurge(tx, ['rolled-back-handle'], true);
      throw new Error('change failed');
    })).rejects.toThrow('change failed');
    expect(await rowsFor('rolled-back-handle')).toHaveLength(0);
  });
});

describe('purge outbox: draining (SM-002)', () => {
  it('a successful purge removes the row', async () => {
    await recordPurge(db, ['drain-ok'], false);
    const purge = vi.fn(async () => {});
    expect(await drainPurgeOutbox(db, purge)).toEqual({ done: 1, failed: 0 });
    expect(purge).toHaveBeenCalledWith({ handles: ['drain-ok'], sitemap: false }, expect.any(String));
    expect(await rowsFor('drain-ok')).toHaveLength(0);
  });

  it('failures are retried with backoff until they succeed, and repeated failure is reported as stuck', async () => {
    await recordPurge(db, ['drain-flaky'], true);
    let calls = 0;
    const purge = vi.fn(async () => { calls++; if (calls <= STUCK_AFTER + 1) throw new Error('revalidate failed: 503'); });
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (let i = 1; i <= STUCK_AFTER + 1; i++) {
      expect(await drainPurgeOutbox(db, purge)).toEqual({ done: 0, failed: 1 });
      const [row] = await rowsFor('drain-flaky');
      expect(row!.attempts).toBe(i);
      expect(row!.lastError).toBe('revalidate failed: 503');
      expect(row!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now()); // not retried before its backoff
      expect(await drainPurgeOutbox(db, purge)).toEqual({ done: 0, failed: 0 });
      await makeAllDue();
    }
    const msgs = logs.mock.calls.map(([m]) => JSON.parse(String(m)).msg);
    logs.mockRestore();
    expect(msgs.filter((m) => m === 'purge.retry')).toHaveLength(STUCK_AFTER - 1);
    expect(msgs.filter((m) => m === 'purge.stuck')).toHaveLength(2);
    expect(await drainPurgeOutbox(db, purge)).toEqual({ done: 1, failed: 0 });
    expect(await rowsFor('drain-flaky')).toHaveLength(0);
  });

  it('concurrent drains never purge the same row twice', async () => {
    for (let i = 0; i < 30; i++) await recordPurge(db, [`drain-par-${i}`], false);
    const seen: string[] = [];
    const purge = async (p: { handles: string[] }) => { await new Promise((r) => setTimeout(r, 5)); seen.push(p.handles[0]!); };
    const results = await Promise.all(Array.from({ length: 4 }, () => drainPurgeOutbox(db, purge, 10)));
    const total = results.reduce((n, r) => n + r.done, 0);
    expect(new Set(seen).size).toBe(seen.length);
    expect(total).toBe(seen.length);
    while ((await drainPurgeOutbox(db, purge, 10)).done) { /* drain the rest */ }
    expect(new Set(seen).size).toBe(30);
    expect(seen).toHaveLength(30);
  });

  it('a crashed drainer’s claim expires and the row is picked up again', async () => {
    await recordPurge(db, ['drain-crash'], false);
    // Simulate a drainer that claimed the row and died: attempts bumped, row leased into the future.
    await db.execute(sql`update purge_outbox set attempts = 1, next_attempt_at = now() + interval '2 minutes'`);
    const purge = vi.fn(async () => {});
    expect((await drainPurgeOutbox(db, purge)).done).toBe(0);
    await makeAllDue(); // the lease runs out
    expect((await drainPurgeOutbox(db, purge)).done).toBe(1);
  });

  it('backoff doubles from 5 s and is capped at 15 minutes', () => {
    expect([1, 2, 3, 4].map(backoffSeconds)).toEqual([5, 10, 20, 40]);
    expect(backoffSeconds(30)).toBe(900);
  });
});
