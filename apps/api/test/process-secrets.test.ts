/**
 * SM-040 regression: in production each process starts with only the secrets it uses. The API task no longer gets
 * the AI key or the purge secret, and the worker no longer gets the Turnstile secret; neither may refuse to start
 * for a secret it does not hold, and each must still refuse to start without its own. No database or Redis needed.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { config, requireProcessSecrets, resetConfig } from '../src/config.js';

const saved = { ...process.env };
const base = {
  NODE_ENV: 'production', DATABASE_URL: 'postgres://unused', COOKIE_SECRET: 'x'.repeat(40), OTP_HMAC_KEY: 'o'.repeat(40),
  COOKIE_SECURE: 'true', DEV_EXPOSE_OTP: 'false', EMAIL_TRANSPORT: 'ses'
};

function env(extra: Record<string, string>) {
  process.env = { ...saved, ...base, ...extra };
  delete process.env.TURNSTILE_SECRET;
  delete process.env.REVALIDATE_SECRET;
  delete process.env.ANTHROPIC_API_KEY;
  Object.assign(process.env, extra);
  resetConfig();
  return config();
}

afterEach(() => { process.env = saved; resetConfig(); });

describe('per-process secrets (SM-040)', () => {
  it('the API starts with the Turnstile secret and no AI key or purge secret', () => {
    const c = env({ TURNSTILE_SECRET: 't' });
    expect(() => requireProcessSecrets('api', c)).not.toThrow();
    expect(c.ANTHROPIC_API_KEY).toBe('');
    expect(c.REVALIDATE_SECRET).toBe('');
  });

  it('the worker starts with the purge secret and AI key and no Turnstile secret', () => {
    const c = env({ REVALIDATE_SECRET: 'r', ANTHROPIC_API_KEY: 'k' });
    expect(() => requireProcessSecrets('worker', c)).not.toThrow();
    expect(c.TURNSTILE_SECRET).toBe('');
  });

  it('each process still refuses to start without its own secret in production', () => {
    const worker = env({ REVALIDATE_SECRET: 'r' });
    expect(() => requireProcessSecrets('api', worker)).toThrow(/TURNSTILE_SECRET is required/);
    const api = env({ TURNSTILE_SECRET: 't' });
    expect(() => requireProcessSecrets('worker', api)).toThrow(/REVALIDATE_SECRET is required/);
  });

  it('outside production nothing is required', () => {
    const c = env({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    expect(() => requireProcessSecrets('api', c)).not.toThrow();
    expect(() => requireProcessSecrets('worker', c)).not.toThrow();
  });
});
