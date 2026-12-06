import { Body, Controller, HttpCode, HttpStatus, Post, Req as R, Res as S, UseGuards } from '@nestjs/common';
import { OtpRequestBody, OtpVerifyBody } from '@superme/shared';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe.js';
import { apiError } from '../common/errors.js';
import { ANON_COOKIE, clearAnonCookie, clearSessionCookie, setSessionCookie } from '../common/cookies.js';
import { clientIp, Req, Res, userAgent } from '../common/request.js';
import { OtpService } from './otp.service.js';
import { AuthService } from './auth.service.js';
import { TurnstileService } from './turnstile.service.js';
import { AuthGuard } from './session.guard.js';
import { SessionService } from './session.service.js';

const RequestBody = OtpRequestBody.extend({ turnstileToken: z.string().max(2048).optional() });

@Controller('auth')
export class AuthController {
  constructor(
    private readonly otp: OtpService,
    private readonly auth: AuthService,
    private readonly turnstile: TurnstileService,
    private readonly sessions: SessionService
  ) {}

  @Post('otp/request')
  @HttpCode(HttpStatus.OK)
  async request(@Body(new ZodPipe(RequestBody)) body: z.infer<typeof RequestBody>, @R() req: Req) {
    await this.turnstile.check(body.turnstileToken, clientIp(req), 'otp');
    const r = await this.otp.send(body.email, clientIp(req));
    return { ok: true, email: body.email, ...r };
  }

  @Post('otp/verify')
  @HttpCode(HttpStatus.OK)
  async verify(@Body(new ZodPipe(OtpVerifyBody)) body: z.infer<typeof OtpVerifyBody>, @R() req: Req, @S({ passthrough: true }) res: Res) {
    const consented = body.acceptTerms === true && body.ageConfirmed === true;
    if (consented) {
      await this.otp.verify(body.email, body.code, clientIp(req));
    } else {
      // The code is checked BEFORE looking the account up, so a wrong guess gets the same answer whether or not the
      // email has an account (SM-010). A correct code is only confirmed here, not used up: a new account must
      // first accept the notice and confirm 18+, and then sends the same code again.
      await this.otp.verify(body.email, body.code, clientIp(req), { consume: false });
      if (!(await this.auth.userExists(body.email))) {
        throw apiError(HttpStatus.BAD_REQUEST, 'consent_required', 'Please accept the terms and privacy notice, and confirm you’re 18 or older.');
      }
      await this.otp.verify(body.email, body.code, null);
    }
    const r = await this.auth.signIn(body.email, req.cookies?.[ANON_COOKIE], clientIp(req), userAgent(req), consented);
    if (!r) throw apiError(HttpStatus.FORBIDDEN, 'account_unavailable', 'This account can’t sign in. Contact support.');
    setSessionCookie(res, r.token);
    clearAnonCookie(res);
    return { ok: true, user: r.user, created: r.created };
  }

  @Post('sign-out')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  async signOut(@R() req: Req, @S({ passthrough: true }) res: Res) {
    if (req.sessionId) await this.sessions.revoke(req.sessionId, req.user!.id, clientIp(req));
    clearSessionCookie(res);
    return { ok: true };
  }

  @Post('sign-out-everywhere')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  async signOutAll(@R() req: Req, @S({ passthrough: true }) res: Res) {
    await this.sessions.revokeAll(req.user!.id, clientIp(req));
    clearSessionCookie(res);
    return { ok: true };
  }
}
