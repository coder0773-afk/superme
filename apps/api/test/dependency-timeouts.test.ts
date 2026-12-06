/**
 * SM-039 regression: when Redis or Postgres is down or hangs, the API answers 503 within seconds instead of
 * holding requests open. "Down" is a closed port (connection refused); "hangs" is a server that accepts the
 * connection and never replies, as during a failover or a network black hole.
 * Uses the test Postgres and Redis for the dependency that stays healthy.
 */
import 'reflect-metadata';
import { afterAll, describe, expect, it } from 'vitest';
import net from 'node:net';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createDb, sql } from '@superme/db';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://superme:superme@localhost:5432/superme_test';
const TEST_REDIS = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15';
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: TEST_DB, REDIS_URL: TEST_REDIS,
  COOKIE_SECRET: 'test-secret-test-secret-test-secret-123', DEV_EXPOSE_OTP: 'true', APP_ORIGIN: 'http://localhost:3000',
  ANTHROPIC_API_KEY: '', TURNSTILE_SECRET: '', EMAIL_TRANSPORT: 'console'
});

const { createApp, dependencyDown } = await import('../src/app.js');
const { resetConfig } = await import('../src/config.js');

/** A TCP server that accepts connections and never answers. */
async function blackHole(): Promise<{ port: number; close: () => void }> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((s) => { sockets.add(s); s.on('error', () => {}); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { port: (server.address() as net.AddressInfo).port, close: () => { for (const s of sockets) s.destroy(); server.close(); } };
}
/** A port with nothing listening: connection refused, like a stopped service. */
async function closedPort(): Promise<number> {
  const h = await blackHole();
  h.close();
  return h.port;
}

const cleanups: (() => unknown)[] = [];
afterAll(async () => { for (const c of cleanups.reverse()) await c(); });

async function appWith(env: Record<string, string>): Promise<NestFastifyApplication> {
  Object.assign(process.env, env);
  resetConfig();
  const app = await createApp();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  Object.assign(process.env, { DATABASE_URL: TEST_DB, REDIS_URL: TEST_REDIS });
  resetConfig();
  // Closing waits on the broken connection; bound it so the test run cannot hang.
  cleanups.push(() => Promise.race([app.close(), new Promise((r) => setTimeout(r, 3000))]));
  return app;
}

/** Status, body and elapsed ms of a request; 'hung' if it took longer than `limitMs`. */
async function timed(app: NestFastifyApplication, method: 'GET' | 'POST', url: string, payload?: unknown, limitMs = 9000) {
  const t0 = Date.now();
  const r = await Promise.race([
    app.inject({ method, url, payload: payload as never, headers: { origin: 'http://localhost:3000', ...(payload ? { 'content-type': 'application/json' } : {}) } }),
    new Promise<'hung'>((r) => setTimeout(() => r('hung'), limitMs))
  ]);
  const ms = Date.now() - t0;
  if (r === 'hung') return { status: 'hung' as const, code: undefined, body: undefined, ms };
  const body = r.body ? JSON.parse(r.body) : null;
  return { status: r.statusCode, code: body?.error?.code as string | undefined, body, ms };
}

const otpRequest = (app: NestFastifyApplication, n: string) => timed(app, 'POST', '/auth/otp/request', { email: `down-${n}@example.com` });

describe('Redis unavailable (SM-039)', () => {
  it('stopped (connection refused): health and code requests answer 503 within seconds', async () => {
    const app = await appWith({ REDIS_URL: `redis://127.0.0.1:${await closedPort()}` });
    const h = await timed(app, 'GET', '/health');
    expect(h.status).toBe(503);
    expect(h.ms).toBeLessThan(4000);
    const o = await otpRequest(app, 'refused');
    expect([o.status, o.code]).toEqual([503, 'unavailable']);
    expect(o.ms).toBeLessThan(5000);
  });

  it('hanging (accepts, never replies): health and code requests answer 503 within seconds', async () => {
    const hole = await blackHole();
    cleanups.push(hole.close);
    const app = await appWith({ REDIS_URL: `redis://127.0.0.1:${hole.port}` });
    const h = await timed(app, 'GET', '/health');
    expect(h.status).toBe(503);
    expect(h.ms).toBeLessThan(4000);
    const o = await otpRequest(app, 'hole');
    expect([o.status, o.code]).toEqual([503, 'unavailable']);
    expect(o.ms).toBeLessThan(8000);
  });
});

describe('Postgres unavailable (SM-039)', () => {
  it('hanging: health and a database read answer 503 within seconds', async () => {
    const hole = await blackHole();
    cleanups.push(hole.close);
    const app = await appWith({ DATABASE_URL: `postgres://superme:superme@127.0.0.1:${hole.port}/superme` });
    const h = await timed(app, 'GET', '/health');
    expect(h.status).toBe(503);
    expect(h.ms).toBeLessThan(4000);
    const p = await timed(app, 'GET', '/public/profiles/someone');
    expect([p.status, p.code]).toEqual([503, 'unavailable']);
    expect(p.ms).toBeLessThan(8000);
  });

  it('stopped (connection refused): a database read answers 503, not 500', async () => {
    const app = await appWith({ DATABASE_URL: `postgres://superme:superme@127.0.0.1:${await closedPort()}/superme` });
    const p = await timed(app, 'GET', '/public/profiles/someone');
    expect([p.status, p.code]).toEqual([503, 'unavailable']);
  });

  it('a query running past the statement timeout is cancelled and reported as unavailable', async () => {
    const { db, pool } = createDb(TEST_DB, 1, { statementMs: 300 });
    cleanups.push(() => pool.end());
    const t0 = Date.now();
    const err = await db.execute(sql`select pg_sleep(3)`).then(() => null, (e: unknown) => e);
    expect(err).toBeTruthy();
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(dependencyDown(err)).toBe(true);
  });
});

describe('dependencyDown', () => {
  it('does not treat ordinary bugs or constraint errors as an outage', () => {
    expect(dependencyDown(new TypeError('x is undefined'))).toBe(false);
    expect(dependencyDown(Object.assign(new Error('duplicate key'), { code: '23505' }))).toBe(false);
  });
});
