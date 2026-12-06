import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { LIMITS } from '@superme/shared';
import { config } from '../config.js';
import { hmac, otpCode, safeEqual } from '../common/crypto.js';
import { apiError } from '../common/errors.js';
import { RateLimitService } from '../infra/rate-limit.service.js';
import { QUEUES, REDIS } from '../infra/tokens.js';
import type { Queues } from '../infra/queues.js';

type Stored = { h: string; attempts: number; sentAt: number };

/**
 * Email one-time codes. Only an HMAC of the code is stored, in Redis, for 10 minutes.
 * Limits: one send per 30 s, 5 sends per email per hour, 20 per IP per hour, 5 wrong tries per code.
 */
@Injectable()
export class OtpService {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(QUEUES) private readonly queues: Queues,
    private readonly limits: RateLimitService
  ) {}

  private key = (email: string) => `otp:${email}`;
  private digest = (email: string, code: string) => hmac(config().COOKIE_SECRET, `${email}:${code}`);

  async send(email: string, ip: string | null): Promise<{ resendIn: number; devCode?: string }> {
    const existing = await this.redis.get(this.key(email));
    if (existing) {
      const s = JSON.parse(existing) as Stored;
      const wait = LIMITS.otpResendSeconds - Math.floor((Date.now() - s.sentAt) / 1000);
      if (wait > 0) throw apiError(HttpStatus.TOO_MANY_REQUESTS, 'resend_too_soon', `You can ask for a new code in ${wait} seconds.`, { retryAfter: wait });
    }
    await this.limits.hit(`otp:email:${email}`, LIMITS.otpPerEmailPerHour, 3600, 'Too many codes for this email. Try again in an hour.');
    if (ip) await this.limits.hit(`otp:ip:${ip}`, LIMITS.otpPerIpPerHour, 3600);
    const code = otpCode();
    const stored: Stored = { h: this.digest(email, code), attempts: 0, sentAt: Date.now() };
    await this.redis.set(this.key(email), JSON.stringify(stored), 'EX', LIMITS.otpTtlSeconds);
    await this.queues.email.add('otp', { to: email, template: 'otp', data: { code } }, { priority: 1 });
    return { resendIn: LIMITS.otpResendSeconds, ...(config().DEV_EXPOSE_OTP ? { devCode: code } : {}) };
  }

  /** Atomically-enough checks the code; deletes it on success or after too many attempts. */
  async verify(email: string, code: string): Promise<void> {
    const raw = await this.redis.get(this.key(email));
    if (!raw) throw apiError(HttpStatus.BAD_REQUEST, 'code_expired', 'That code has expired. Ask for a new one.');
    const s = JSON.parse(raw) as Stored;
    if (s.attempts >= LIMITS.otpMaxAttempts) {
      await this.redis.del(this.key(email));
      throw apiError(HttpStatus.BAD_REQUEST, 'too_many_attempts', 'Too many wrong tries. Ask for a new code.');
    }
    if (!safeEqual(s.h, this.digest(email, code))) {
      s.attempts += 1;
      const ttl = await this.redis.ttl(this.key(email));
      await this.redis.set(this.key(email), JSON.stringify(s), 'EX', Math.max(ttl, 1));
      const left = LIMITS.otpMaxAttempts - s.attempts;
      throw apiError(HttpStatus.BAD_REQUEST, 'wrong_code', left > 0 ? `That code isn’t right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong tries. Ask for a new code.');
    }
    await this.redis.del(this.key(email));
  }
}
