import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { config } from '../config.js';
import { apiError } from '../common/errors.js';

/** The widget `action` each protected form sets (apps/web Turnstile `action` prop); checked server-side (SM-018). */
export type TurnstileAction = 'otp' | 'draft';

type SiteVerify = { success?: boolean; hostname?: string; action?: string; 'error-codes'?: string[] };

/**
 * Cloudflare Turnstile bot check. Disabled when no secret is configured (dev/test).
 *
 * A token passes only if Cloudflare confirms it AND it was solved on our hostname for this form's action, so a
 * token farmed on another site or on another form is refused (SM-018).
 * If Cloudflare can't be reached or answers with something unreadable, the request is refused with 503 (fail
 * closed). TURNSTILE_FAIL_OPEN=true lets operations admit requests during a Cloudflare incident instead; per-email
 * and per-IP limits and the AI budget still apply then.
 */
@Injectable()
export class TurnstileService {
  private readonly log = new Logger('turnstile');

  async check(token: string | undefined, ip: string | null, action: TurnstileAction): Promise<void> {
    const c = config();
    if (!c.TURNSTILE_SECRET) return;
    if (!token) throw apiError(HttpStatus.BAD_REQUEST, 'bot_check', 'Please complete the security check.');
    let j: SiteVerify;
    try {
      const body = new URLSearchParams({ secret: c.TURNSTILE_SECRET, response: token, ...(ip ? { remoteip: ip } : {}) });
      const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body, signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`siteverify HTTP ${r.status}`);
      j = (await r.json()) as SiteVerify;
      if (typeof j?.success !== 'boolean') throw new Error('siteverify answer unreadable');
    } catch (e) {
      const why = (e as Error).message;
      if (c.TURNSTILE_FAIL_OPEN) {
        this.log.warn(JSON.stringify({ msg: 'turnstile.unavailable', policy: 'open', why }));
        return;
      }
      this.log.warn(JSON.stringify({ msg: 'turnstile.unavailable', policy: 'closed', why }));
      throw apiError(HttpStatus.SERVICE_UNAVAILABLE, 'bot_check_unavailable', 'We can’t run the security check right now. Please try again in a minute.');
    }
    const host = new URL(c.APP_ORIGIN).hostname;
    if (!j.success || j.hostname !== host || j.action !== action) {
      if (j.success) this.log.warn(JSON.stringify({ msg: 'turnstile.mismatch', hostnameOk: j.hostname === host, action: j.action ?? null, expected: action }));
      throw apiError(HttpStatus.BAD_REQUEST, 'bot_check', 'The security check failed. Please try again.');
    }
  }
}
