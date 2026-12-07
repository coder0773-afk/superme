/**
 * SM-021 regression: sign-in and deletion codes use their own key (OTP_HMAC_KEY), not COOKIE_SECRET, and the key can be
 * rotated without breaking codes already sent: during the window the previous key is accepted, afterwards it is not.
 * Needs Redis only: TEST_REDIS_URL, default redis://localhost:6379/12.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';
import { Redis } from 'ioredis';

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/12';
const KEY_A = 'otp-key-a-otp-key-a-otp-key-a-otp-key-a';
const KEY_B = 'otp-key-b-otp-key-b-otp-key-b-otp-key-b';
const COOKIE = 'cookie-secret-cookie-secret-cookie-secret';
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: 'postgres://unused', REDIS_URL, EMAIL_TRANSPORT: 'console',
  COOKIE_SECRET: COOKIE, OTP_HMAC_KEY: KEY_A, OTP_HMAC_KEY_PREVIOUS: '', DEV_EXPOSE_OTP: 'true'
});

const { OtpService } = await import('../src/auth/otp.service.js');
const { RateLimitService } = await import('../src/infra/rate-limit.service.js');
const { otpCodeOf } = await import('../src/jobs/email.js');
const { config, resetConfig } = await import('../src/config.js');
type EmailJob = import('../src/infra/queues.js').EmailJob;

let redis: Redis;
let n = 0;
const keys = (current: string, previous = '', cookie = COOKIE) => {
  Object.assign(process.env, { OTP_HMAC_KEY: current, OTP_HMAC_KEY_PREVIOUS: previous, COOKIE_SECRET: cookie });
  resetConfig();
};

async function result(p: Promise<void>): Promise<string> {
  try { await p; return 'ok'; } catch (e) {
    if (e instanceof HttpException) return (e.getResponse() as { error: { code: string } }).error.code;
    throw e;
  }
}

function service() {
  const add = vi.fn(async (_n: string, _d: EmailJob) => undefined);
  return { otp: new OtpService(redis, { email: { add } } as never, new RateLimitService(redis)), add };
}

beforeAll(async () => { redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 1 }); await redis.flushdb(); });
afterAll(async () => { keys(KEY_A); await redis?.quit(); });

describe('OTP key and rotation (SM-021)', () => {
  it('codes do not depend on COOKIE_SECRET: changing it leaves a sent code valid', async () => {
    keys(KEY_A);
    const { otp } = service();
    const email = `cookie-${++n}@example.com`;
    const { devCode } = await otp.send(email, null);
    keys(KEY_A, '', 'a-different-cookie-secret-a-different-cookie');
    expect(await result(otp.verify(email, devCode!, null))).toBe('ok');
  });

  it('during a rotation a code and an email job made under the previous key still work', async () => {
    keys(KEY_A);
    const { otp, add } = service();
    const email = `rotate-${++n}@example.com`;
    const { devCode } = await otp.send(email, null);
    const job = add.mock.calls[0]![1];
    keys(KEY_B, KEY_A); // rotation: new key live, old key kept as previous
    expect(otpCodeOf(job)).toBe(devCode);
    expect(await result(otp.verify(email, devCode!, null))).toBe('ok');
  });

  it('a deletion code made under the previous key also works during the rotation', async () => {
    keys(KEY_A);
    const { otp } = service();
    const email = `rotate-del-${++n}@example.com`;
    const { devCode } = await otp.send(email, null, 'delete');
    keys(KEY_B, KEY_A);
    expect(await result(otp.verify(email, devCode!, null, { purpose: 'delete' }))).toBe('ok');
  });

  it('after the rotation window (previous key removed) old codes and jobs are refused', async () => {
    keys(KEY_A);
    const { otp, add } = service();
    const email = `after-${++n}@example.com`;
    const { devCode } = await otp.send(email, null);
    keys(KEY_B);
    expect(() => otpCodeOf(add.mock.calls[0]![1])).toThrow();
    expect(await result(otp.verify(email, devCode!, null))).toBe('wrong_code');
  });

  it('new codes use the current key; the previous key is never used to issue', async () => {
    keys(KEY_B, KEY_A);
    const { otp, add } = service();
    const email = `issue-${++n}@example.com`;
    const { devCode } = await otp.send(email, null);
    keys(KEY_B); // previous dropped: a code issued during the window keeps working
    expect(otpCodeOf(add.mock.calls[0]![1])).toBe(devCode);
    expect(await result(otp.verify(email, devCode!, null))).toBe('ok');
  });

  it('production refuses to start without OTP_HMAC_KEY, and rejects a short one', () => {
    const saved = { ...process.env };
    try {
      Object.assign(process.env, { NODE_ENV: 'production', COOKIE_SECURE: 'true', DEV_EXPOSE_OTP: 'false', EMAIL_TRANSPORT: 'ses', OTP_HMAC_KEY: '' });
      resetConfig();
      expect(() => config()).toThrow(/OTP_HMAC_KEY is required/);
      process.env.OTP_HMAC_KEY = 'short';
      resetConfig();
      const exit = vi.spyOn(process, 'exit').mockImplementation((() => { throw new Error('exit'); }) as never);
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(() => config()).toThrow('exit');
      expect(String(err.mock.calls[0]?.[1])).toMatch(/OTP_HMAC_KEY must be at least 32/);
      exit.mockRestore(); err.mockRestore();
    } finally {
      process.env = saved;
      resetConfig();
    }
  });
});
