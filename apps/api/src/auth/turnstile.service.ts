import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { config } from '../config.js';
import { apiError } from '../common/errors.js';

/** Cloudflare Turnstile bot check. Disabled when no secret is configured (dev/test). */
@Injectable()
export class TurnstileService {
  private readonly log = new Logger('turnstile');
  async check(token: string | undefined, ip: string | null): Promise<void> {
    const secret = config().TURNSTILE_SECRET;
    if (!secret) return;
    if (!token) throw apiError(HttpStatus.BAD_REQUEST, 'bot_check', 'Please complete the security check.');
    try {
      const body = new URLSearchParams({ secret, response: token, ...(ip ? { remoteip: ip } : {}) });
      const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body, signal: AbortSignal.timeout(5000) });
      const j = (await r.json()) as { success: boolean };
      if (!j.success) throw apiError(HttpStatus.BAD_REQUEST, 'bot_check', 'The security check failed. Please try again.');
    } catch (e) {
      if (e instanceof Error && 'getStatus' in e) throw e;
      this.log.warn(`turnstile unreachable: ${(e as Error).message}`);
      // Fail open on network errors so an outage does not block sign-in; rate limits still apply.
    }
  }
}
