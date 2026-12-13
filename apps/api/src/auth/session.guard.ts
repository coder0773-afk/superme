import { CanActivate, createParamDecorator, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { SessionService } from './session.service.js';
import { HINT_COOKIE, readSessionCookie, setHintCookie, setSessionCookie } from '../common/cookies.js';
import { apiError, forbidden, unauthorized } from '../common/errors.js';
import { RateLimitService } from '../infra/rate-limit.service.js';
import type { Req, Res } from '../common/request.js';

/** Resolves the session cookie; a valid cookie under the legacy name is re-issued under the current one (SM-019). */
async function attach(sessions: SessionService, ctx: ExecutionContext): Promise<boolean> {
  const req = ctx.switchToHttp().getRequest<Req>();
  const { token, legacy } = readSessionCookie(req.cookies);
  const s = await sessions.resolve(token);
  if (!s) return false;
  req.user = s.user;
  req.sessionId = s.sessionId;
  req.role = s.role;
  req.sessionCreatedAt = s.createdAt;
  const left = (s.expiresAt.getTime() - Date.now()) / 1000;
  if (legacy) setSessionCookie(ctx.switchToHttp().getResponse<Res>(), token!, left);
  // Sessions from before the hint existed (SM-034) get it on their next signed-in request.
  else if (req.cookies?.[HINT_COOKIE] !== '1') setHintCookie(ctx.switchToHttp().getResponse<Res>(), left);
  return true;
}

/** Attaches req.user when the session cookie is valid; rejects otherwise. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (!(await attach(this.sessions, ctx))) throw unauthorized();
    return true;
  }
}

/** Like AuthGuard but never rejects: for routes that work signed in or out. */
@Injectable()
export class OptionalAuthGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    await attach(this.sessions, ctx);
    return true;
  }
}

/** Admin pages need a sign-in from the last 12 hours, not just any live session (sessions last up to 30 days). */
export const ADMIN_SESSION_MAX_HOURS = 12;

/**
 * For /admin routes. The role is read from the database on every request (SessionService.resolve), so revoking it
 * on the server takes effect at once. Signed out: 401. Signed in without the role: 403. Admin with an older
 * sign-in: 401 `reauth`. Each admin is limited to 300 requests a minute.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly sessions: SessionService, private readonly limits: RateLimitService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (!(await attach(this.sessions, ctx))) throw unauthorized();
    const req = ctx.switchToHttp().getRequest<Req>();
    if (req.role !== 'admin') throw forbidden('This page is only for Super Me admins.');
    if (Date.now() - req.sessionCreatedAt!.getTime() > ADMIN_SESSION_MAX_HOURS * 3600_000) {
      throw apiError(HttpStatus.UNAUTHORIZED, 'reauth', `For admin pages, sign in again (admin sign-ins last ${ADMIN_SESSION_MAX_HOURS} hours).`);
    }
    await this.limits.hit(`admin:${req.user!.id}`, 300, 60);
    return true;
  }
}

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Req>().user);
