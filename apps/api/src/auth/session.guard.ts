import { CanActivate, createParamDecorator, ExecutionContext, Injectable } from '@nestjs/common';
import { SessionService } from './session.service.js';
import { HINT_COOKIE, readSessionCookie, setHintCookie, setSessionCookie } from '../common/cookies.js';
import { unauthorized } from '../common/errors.js';
import type { Req, Res } from '../common/request.js';

/** Resolves the session cookie; a valid cookie under the legacy name is re-issued under the current one (SM-019). */
async function attach(sessions: SessionService, ctx: ExecutionContext): Promise<boolean> {
  const req = ctx.switchToHttp().getRequest<Req>();
  const { token, legacy } = readSessionCookie(req.cookies);
  const s = await sessions.resolve(token);
  if (!s) return false;
  req.user = s.user;
  req.sessionId = s.sessionId;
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

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Req>().user);
