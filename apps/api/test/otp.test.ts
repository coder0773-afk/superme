/**
 * SM-003 / SM-020 regression: OTP verification must be atomic, single-use and throttled.
 * Needs Redis only (no Postgres): TEST_REDIS_URL, default redis://localhost:6379/14.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HttpException } from '@nestjs/common';
import { Redis } from 'ioredis';
import { LIMITS } from '@superme/shared';

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/14';
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: 'postgres://unused', REDIS_URL,
  COOKIE_SECRET: 'test-secret-test-secret-test-secret-123', DEV_EXPOSE_OTP: 'true'
});

const { OtpService } = await import('../src/auth/otp.service.js');
const { RateLimitService } = await import('../src/infra/rate-limit.service.js');

let redis: Redis;
let otp: InstanceType<typeof OtpService>;
let seq = 0;
let email = '';
let ip = '';

const fakeQueues = { email: { add: async () => undefined } } as never;

/** The error code a verify attempt produced, or 'ok'. */
async function attempt(code: string, from = ip): Promise<string> {
  try {
    await otp.verify(email, code, from);
    return 'ok';
  } catch (e) {
    if (e instanceof HttpException) return (e.getResponse() as { error: { code: string } }).error.code;
    throw e;
  }
}

async function issue(): Promise<string> {
  const r = await otp.send(email, ip);
  return r.devCode!;
}

/** A wrong code that is guaranteed to differ from `code`. */
const wrong = (code: string) => (code === '111111' ? '222222' : '111111');

beforeAll(async () => {
  redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 1 });
  await redis.flushdb();
  otp = new OtpService(redis, fakeQueues, new RateLimitService(redis));
});
afterAll(async () => { await redis?.quit(); });
beforeEach(() => {
  seq += 1;
  email = `otp-${seq}@example.com`;
  ip = `198.51.100.${seq}`;
});

describe('OTP verification (SM-003, SM-020)', () => {
  it('50 concurrent wrong guesses: exactly the allowed number are evaluated, then the code is locked', async () => {
    const code = await issue();
    const results = await Promise.all(Array.from({ length: 50 }, () => attempt(wrong(code))));
    expect(results.filter((r) => r === 'wrong_code')).toHaveLength(LIMITS.otpMaxAttempts);
    // Every other attempt is refused without being evaluated: the first sees the lock (and removes the code),
    // the rest find no code at all.
    const refused = results.filter((r) => r !== 'wrong_code');
    expect(refused).toHaveLength(50 - LIMITS.otpMaxAttempts);
    expect(new Set(refused)).toEqual(new Set(['too_many_attempts', 'code_expired']));
    expect(refused.filter((r) => r === 'too_many_attempts')).toHaveLength(1);
    // The real code no longer works once locked.
    expect(await attempt(code)).toBe('code_expired');
  });

  it('a correct code works exactly once, even with concurrent submissions', async () => {
    const code = await issue();
    const results = await Promise.all(Array.from({ length: 20 }, () => attempt(code)));
    expect(results.filter((r) => r === 'ok')).toHaveLength(1);
    expect(new Set(results.filter((r) => r !== 'ok'))).toEqual(new Set(['code_expired']));
    expect(await attempt(code)).toBe('code_expired'); // replay
  });

  it('a correct code racing many wrong ones: at most one success and never more than the allowed wrong tries', async () => {
    const code = await issue();
    const calls = Array.from({ length: 30 }, (_, i) => (i === 17 ? attempt(code) : attempt(wrong(code))));
    const results = await Promise.all(calls);
    expect(results.filter((r) => r === 'ok').length).toBeLessThanOrEqual(1);
    expect(results.filter((r) => r === 'wrong_code').length).toBeLessThanOrEqual(LIMITS.otpMaxAttempts);
  });

  it('wrong tries count down, then lock; the locked code is gone, even the right one fails', async () => {
    const code = await issue();
    for (let i = 0; i < LIMITS.otpMaxAttempts; i++) expect(await attempt(wrong(code))).toBe('wrong_code');
    expect(await attempt(code)).toBe('too_many_attempts');
    expect(await attempt(code)).toBe('code_expired');
  });

  it('a wrong try keeps the original expiry (no extension)', async () => {
    const code = await issue();
    await redis.pexpire(`otp:${email}`, 5000);
    expect(await attempt(wrong(code))).toBe('wrong_code');
    const left = await redis.pttl(`otp:${email}`);
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThanOrEqual(5000);
  });

  it('an expired code is rejected', async () => {
    const code = await issue();
    await redis.del(`otp:${email}`);
    expect(await attempt(code)).toBe('code_expired');
  });

  it('issuing a new code invalidates the previous one', async () => {
    const first = await issue();
    // Skip the 30 s resend cooldown by back-dating the stored record.
    const raw = JSON.parse((await redis.get(`otp:${email}`))!);
    await redis.set(`otp:${email}`, JSON.stringify({ ...raw, sentAt: Date.now() - 60_000 }), 'EX', 600);
    const second = await issue();
    if (first !== second) expect(await attempt(first)).toBe('wrong_code');
    expect(await attempt(second)).toBe('ok');
  });

  it('code checks are rate limited per IP, across emails', async () => {
    for (let i = 0; i < LIMITS.otpVerifyPerIpPerHour; i++) {
      email = `ip-limit-${seq}-${i}@example.com`;
      expect(await attempt('123456')).toBe('code_expired');
    }
    email = `ip-limit-${seq}-last@example.com`;
    expect(await attempt('123456')).toBe('rate_limited');
    // A different IP is unaffected.
    expect(await attempt('123456', '203.0.113.9')).toBe('code_expired');
  });
});
