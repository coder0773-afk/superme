import { z } from 'zod';

const bool = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  APP_ORIGIN: z.string().url().default('http://localhost:3000'),
  COOKIE_SECRET: z.string().min(32, 'COOKIE_SECRET must be at least 32 characters'),
  COOKIE_SECURE: bool,
  /**
   * Key for sign-in and deletion codes (SM-021): their HMAC in Redis, the sealed copy in the email job, and the lockout
   * audit hash. Separate from COOKIE_SECRET. During a rotation, put the old key in OTP_HMAC_KEY_PREVIOUS for at least
   * the code lifetime (10 minutes) plus the email queue's retry window, then remove it (docs/ops/SECRETS.md).
   */
  OTP_HMAC_KEY: z.string().default('').refine((v) => v === '' || v.length >= 32, 'OTP_HMAC_KEY must be at least 32 characters'),
  OTP_HMAC_KEY_PREVIOUS: z.string().default('').refine((v) => v === '' || v.length >= 32, 'OTP_HMAC_KEY_PREVIOUS must be at least 32 characters'),
  DEV_EXPOSE_OTP: bool,
  ANTHROPIC_API_KEY: z.string().default(''),
  AI_MODEL: z.string().default('claude-haiku-5-5'),
  AI_TIMEOUT_MS: z.coerce.number().default(30_000),
  /** Model calls allowed per UTC day across all workers (SM-005); beyond it drafts use the offline drafter. */
  AI_DAILY_CALL_BUDGET: z.coerce.number().int().min(0).default(2000),
  EMAIL_TRANSPORT: z.enum(['console', 'ses']).default('console'),
  EMAIL_FROM: z.string().default('Super Me <hello@superme.in>'),
  AWS_REGION: z.string().default('ap-south-1'),
  TURNSTILE_SECRET: z.string().default(''),
  /** Admit requests when Cloudflare's check can't be reached (SM-018). Default: refuse them. An incident switch. */
  TURNSTILE_FAIL_OPEN: bool,
  WEB_INTERNAL_URL: z.string().default('http://localhost:3000'),
  REVALIDATE_SECRET: z.string().default(''),
  SENTRY_DSN: z.string().default(''),
  /** When set, publishes and privacy changes also invalidate the profile at the CDN edge. */
  CLOUDFRONT_DISTRIBUTION_ID: z.string().default(''),
  NOTICE_VERSION: z.string().default('2026-11-privacy-v1')
});

export type Config = z.infer<typeof Env>;

let cached: Config | undefined;
export function config(): Config {
  if (cached) return cached;
  const parsed = Env.safeParse(process.env);
  if (!parsed.success) {
    console.error('Invalid environment:', z.prettifyError(parsed.error));
    process.exit(1);
  }
  const c = parsed.data;
  if (c.NODE_ENV === 'production') {
    if (c.DEV_EXPOSE_OTP) throw new Error('DEV_EXPOSE_OTP must be false in production');
    if (!c.COOKIE_SECURE) throw new Error('COOKIE_SECURE must be true in production');
    if (!c.OTP_HMAC_KEY) throw new Error('OTP_HMAC_KEY is required in production (SM-021)');
    if (c.EMAIL_TRANSPORT !== 'ses') throw new Error('EMAIL_TRANSPORT must be ses in production (SM-006)');
  }
  cached = c;
  return c;
}

/**
 * Code keys, current first (SM-021). Outside production an unset OTP_HMAC_KEY falls back to COOKIE_SECRET, so existing
 * local setups keep working; production refuses to start without it (above).
 */
export function otpKeys(c: Config = config()): string[] {
  const current = c.OTP_HMAC_KEY || c.COOKIE_SECRET;
  return c.OTP_HMAC_KEY_PREVIOUS && c.OTP_HMAC_KEY_PREVIOUS !== current ? [current, c.OTP_HMAC_KEY_PREVIOUS] : [current];
}

/**
 * Secrets only one process needs (SM-040): each task gets only its own, so the internet-facing API never holds the AI
 * key or the purge secret. Called by each entry point at start-up; in production a missing secret stops the process.
 */
export function requireProcessSecrets(role: 'api' | 'worker', c: Config = config()): void {
  if (c.NODE_ENV !== 'production') return;
  if (role === 'api' && !c.TURNSTILE_SECRET) throw new Error('TURNSTILE_SECRET is required in production');
  if (role === 'worker' && !c.REVALIDATE_SECRET) throw new Error('REVALIDATE_SECRET is required in production');
}

/** Test helper: re-read env. */
export const resetConfig = () => { cached = undefined; };
