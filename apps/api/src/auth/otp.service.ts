import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { AuditService } from '../infra/audit.service.js';
import type { Redis } from 'ioredis';
import { LIMITS } from '@superme/shared';
import { config, otpKeys } from '../config.js';
import { hmac, otpCode, seal } from '../common/crypto.js';
import { OTP_SEAL } from '../jobs/email.js';
import { apiError } from '../common/errors.js';
import { RateLimitService } from '../infra/rate-limit.service.js';
import { QUEUES, REDIS } from '../infra/tokens.js';
import type { Queues } from '../infra/queues.js';

type Stored = { h: string; attempts: number; sentAt: number };

/**
 * What a code is for. A deletion code (SM-019) is stored under its own key and hashed with its purpose, so a sign-in
 * code can never delete an account and a deletion code can never sign anyone in. Sign-in keys and hashes are unchanged.
 */
export type OtpPurpose = 'sign-in' | 'delete';

/**
 * Checks a code in ONE atomic step (SM-003, SM-020): Redis runs the script without interleaving other commands,
 * so concurrent guesses are counted one by one and a correct code can be used exactly once.
 * KEYS[1] = otp key; ARGV[1] = HMAC of the submitted code; ARGV[2] = max wrong tries;
 * ARGV[3] = '1' to use the code up on a match, '0' to only confirm it (wrong tries still count);
 * ARGV[4] = HMAC under the previous key during a key rotation (SM-021), or ''.
 * Returns 'expired' | 'locked' | 'ok' | 'wrong:<attempts so far>'.
 * Comparing HMACs with Lua `==` is not constant-time; that leaks nothing useful, because the attacker cannot
 * compute the HMAC of a guess without the server key.
 */
const VERIFY_SCRIPT = `
local raw = redis.call('GET', KEYS[1])
if not raw then return 'expired' end
local s = cjson.decode(raw)
local max = tonumber(ARGV[2])
if s.attempts >= max then redis.call('DEL', KEYS[1]); return 'locked' end
if s.h == ARGV[1] or (ARGV[4] ~= '' and s.h == ARGV[4]) then
  if ARGV[3] == '1' then redis.call('DEL', KEYS[1]) end
  return 'ok'
end
s.attempts = s.attempts + 1
local ttl = redis.call('PTTL', KEYS[1])
if ttl <= 0 then redis.call('DEL', KEYS[1]) else redis.call('SET', KEYS[1], cjson.encode(s), 'PX', ttl) end
return 'wrong:' .. s.attempts
`;

/**
 * Email one-time codes. Only an HMAC of the code is stored, in Redis, for 10 minutes.
 * Limits: one send per 30 s, 5 sends per email per hour, 20 per IP per hour, 5 wrong tries per code,
 * 60 code checks per IP per hour.
 */
@Injectable()
export class OtpService {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(QUEUES) private readonly queues: Queues,
    private readonly limits: RateLimitService,
    @Optional() private readonly audit?: AuditService
  ) {}

  private key = (email: string, purpose: OtpPurpose) => (purpose === 'delete' ? `otpdel:${email}` : `otp:${email}`);
  /** HMACs of the code under each key, current first (SM-021). */
  private digests = (email: string, code: string, purpose: OtpPurpose) =>
    otpKeys().map((k) => hmac(k, purpose === 'delete' ? `delete:${email}:${code}` : `${email}:${code}`));

  async send(email: string, ip: string | null, purpose: OtpPurpose = 'sign-in'): Promise<{ resendIn: number; devCode?: string }> {
    const existing = await this.redis.get(this.key(email, purpose));
    if (existing) {
      const s = JSON.parse(existing) as Stored;
      const wait = LIMITS.otpResendSeconds - Math.floor((Date.now() - s.sentAt) / 1000);
      if (wait > 0) throw apiError(HttpStatus.TOO_MANY_REQUESTS, 'resend_too_soon', `You can ask for a new code in ${wait} seconds.`, { retryAfter: wait });
    }
    await this.limits.hit(`otp:email:${email}`, LIMITS.otpPerEmailPerHour, 3600, 'Too many codes for this email. Try again in an hour.');
    if (ip) await this.limits.hit(`otp:ip:${ip}`, LIMITS.otpPerIpPerHour, 3600);
    const code = otpCode();
    const stored: Stored = { h: this.digests(email, code, purpose)[0]!, attempts: 0, sentAt: Date.now() };
    await this.redis.set(this.key(email, purpose), JSON.stringify(stored), 'EX', LIMITS.otpTtlSeconds);
    // The code travels to the worker encrypted (SM-006): Redis never holds it in plain text. The email queue also
    // removes jobs once sent (queues.ts).
    const sealedCode = seal(otpKeys()[0]!, OTP_SEAL, code);
    // A deletion code keeps template 'otp' with a purpose field, so a worker still on the previous release sends it.
    await this.queues.email.add('otp', { to: email, template: 'otp', data: purpose === 'delete' ? { sealedCode, purpose } : { sealedCode } }, { priority: 1 });
    return { resendIn: LIMITS.otpResendSeconds, ...(config().DEV_EXPOSE_OTP ? { devCode: code } : {}) };
  }

  /**
   * Checks the code atomically. On a match it is deleted (single use) unless `consume` is false, which only
   * confirms it so the caller can ask for consent first (SM-010). Deleted on the first try after max wrong tries.
   * Pass `ip` null to skip the per-IP count, for a second call within one request.
   */
  async verify(email: string, code: string, ip: string | null, { consume = true, purpose = 'sign-in' as OtpPurpose } = {}): Promise<void> {
    if (ip) await this.limits.hit(`otp:verify:ip:${ip}`, LIMITS.otpVerifyPerIpPerHour, 3600);
    const [h, prev = ''] = this.digests(email, code, purpose);
    const r = String(await this.redis.eval(VERIFY_SCRIPT, 1, this.key(email, purpose), h!, LIMITS.otpMaxAttempts, consume ? '1' : '0', prev));
    if (r === 'ok') return;
    if (r === 'expired') throw apiError(HttpStatus.BAD_REQUEST, 'code_expired', 'That code has expired. Ask for a new one.');
    if (r === 'locked') throw apiError(HttpStatus.BAD_REQUEST, 'too_many_attempts', 'Too many wrong tries. Ask for a new code.');
    const left = LIMITS.otpMaxAttempts - Number(r.slice('wrong:'.length));
    if (left === 0) {
      // The guess that used up the last try: recorded once per code (SM-042). The address is identified by a keyed
      // hash, so the audit log can link repeated lockouts without holding the address itself.
      await this.audit?.record('otp.lockout', { subject: `email:${hmac(otpKeys()[0]!, `audit:${email}`).slice(0, 24)}`, ip });
    }
    throw apiError(HttpStatus.BAD_REQUEST, 'wrong_code', left > 0 ? `That code isn’t right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong tries. Ask for a new code.');
  }
}
