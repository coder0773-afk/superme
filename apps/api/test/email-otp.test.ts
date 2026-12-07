/**
 * SM-006 regression: a sign-in code never sits in Redis or in logs in plain text.
 * Needs Redis only (no Postgres): TEST_REDIS_URL, default redis://localhost:6379/13.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Redis } from 'ioredis';

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/13';
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: 'postgres://unused', REDIS_URL, EMAIL_TRANSPORT: 'console',
  COOKIE_SECRET: 'test-secret-test-secret-test-secret-123', DEV_EXPOSE_OTP: 'true'
});

const { OtpService } = await import('../src/auth/otp.service.js');
const { RateLimitService } = await import('../src/infra/rate-limit.service.js');
const { createQueues } = await import('../src/infra/queues.js');
const { otpCodeOf, render, sendEmail } = await import('../src/jobs/email.js');
const { config, resetConfig } = await import('../src/config.js');
type EmailJob = import('../src/infra/queues.js').EmailJob;

let redis: Redis;
let queues: ReturnType<typeof createQueues>;

/** Every string value stored in the Redis test DB: plain keys, hashes, lists and sorted sets. */
async function everythingInRedis(): Promise<string> {
  const out: string[] = [];
  for (const k of await redis.keys('*')) {
    const t = await redis.type(k);
    out.push(k);
    if (t === 'string') out.push((await redis.get(k)) ?? '');
    if (t === 'hash') out.push(...Object.values(await redis.hgetall(k)));
    if (t === 'list') out.push(...(await redis.lrange(k, 0, -1)));
    if (t === 'zset') out.push(...(await redis.zrange(k, 0, -1)));
  }
  return out.join('\n');
}

beforeAll(async () => {
  redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
  await redis.flushdb();
  queues = createQueues(redis);
});
afterAll(async () => { await Promise.all(Object.values(queues).map((q) => q.close())); await redis?.quit(); });

describe('OTP email job (SM-006)', () => {
  it('after a code is requested, Redis holds no copy of it in plain text, and the worker can still read it', async () => {
    const otp = new OtpService(redis, queues, new RateLimitService(redis));
    const { devCode } = await otp.send('sealed@example.com', '198.51.100.7');
    expect(devCode).toMatch(/^\d{6}$/);
    expect(await everythingInRedis()).not.toContain(devCode!);
    const [job] = await queues.email.getJobs(['waiting', 'prioritized']);
    expect(job!.data.data.code).toBeUndefined();
    expect(otpCodeOf(job!.data)).toBe(devCode);
    expect(job!.opts.removeOnComplete).toBe(true);
    expect(render(job!.data).text).toContain(devCode!);
  });

  it('a sealed code that was altered, or sealed with another key, is refused', async () => {
    const add = vi.fn(async (_n: string, _d: EmailJob) => undefined);
    const otp = new OtpService(redis, { email: { add } } as never, new RateLimitService(redis));
    await otp.send('tamper@example.com', '198.51.100.8');
    const data = add.mock.calls[0]![1];
    const s = data.data.sealedCode!;
    const flipped = s.slice(0, -2) + (s.at(-2) === 'A' ? 'B' : 'A') + s.at(-1);
    expect(() => otpCodeOf({ ...data, data: { sealedCode: flipped } })).toThrow();
    process.env.COOKIE_SECRET = 'another-secret-another-secret-another-1';
    resetConfig();
    try { expect(() => otpCodeOf(data)).toThrow(); } finally {
      process.env.COOKIE_SECRET = 'test-secret-test-secret-test-secret-123';
      resetConfig();
    }
  });

  it('a deletion code is sealed too, and its email says it deletes the account (SM-019)', async () => {
    const add = vi.fn(async (_n: string, _d: EmailJob) => undefined);
    const otp = new OtpService(redis, { email: { add } } as never, new RateLimitService(redis));
    const { devCode } = await otp.send('delete-mail@example.com', null, 'delete');
    const data = add.mock.calls[0]![1];
    expect(data.template).toBe('otp'); // a worker on the previous release can still send it
    expect(data.data).toEqual({ sealedCode: expect.any(String), purpose: 'delete' });
    expect(JSON.stringify(data)).not.toContain(devCode!);
    const m = render(data);
    expect(m.subject).toMatch(/delete your Super Me account/);
    expect(m.text).toContain(devCode!);
    expect(render({ ...data, data: { sealedCode: data.data.sealedCode! } }).subject).toBe(`${devCode} is your Super Me code`);
  });

  it('jobs queued by the previous version (plain code) still send during a rollout', () => {
    expect(otpCodeOf({ to: 'x@example.com', template: 'otp', data: { code: '123456' } })).toBe('123456');
  });

  it('the console transport never logs the code outside local development', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const add = vi.fn(async (_n: string, _d: EmailJob) => undefined);
    const otp = new OtpService(redis, { email: { add } } as never, new RateLimitService(redis));
    const { devCode } = await otp.send('console@example.com', '198.51.100.9');
    await sendEmail(add.mock.calls[0]![1]);
    const line = String(log.mock.calls.at(-1)?.[0]);
    log.mockRestore();
    expect(line).toContain('template=otp');
    expect(line).not.toContain(devCode!);
  });

  it('production refuses the console transport', () => {
    const saved = { ...process.env };
    Object.assign(process.env, { NODE_ENV: 'production', COOKIE_SECURE: 'true', DEV_EXPOSE_OTP: 'false', TURNSTILE_SECRET: 't', REVALIDATE_SECRET: 'r', EMAIL_TRANSPORT: 'console', OTP_HMAC_KEY: 'o'.repeat(40) });
    resetConfig();
    try {
      expect(() => config()).toThrow(/EMAIL_TRANSPORT must be ses/);
      process.env.EMAIL_TRANSPORT = 'ses';
      resetConfig();
      expect(config().EMAIL_TRANSPORT).toBe('ses');
    } finally {
      process.env = saved;
      resetConfig();
    }
  });
});
