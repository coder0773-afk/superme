import { CanActivate, createParamDecorator, ExecutionContext, Injectable } from '@nestjs/common';
import { SessionService } from './session.service.js';
import { SESSION_COOKIE } from '../common/cookies.js';
import { unauthorized } from '../common/errors.js';
import type { Req } from '../common/request.js';

/** Attaches req.user when the session cookie is valid; rejects otherwise. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Req>();
    const s = await this.sessions.resolve(req.cookies?.[SESSION_COOKIE]);
    if (!s) throw unauthorized();
    req.user = s.user;
    req.sessionId = s.sessionId;
    return true;
  }
}

/** Like AuthGuard but never rejects: for routes that work signed in or out. */
@Injectable()
export class OptionalAuthGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Req>();
    const s = await this.sessions.resolve(req.cookies?.[SESSION_COOKIE]);
    if (s) { req.user = s.user; req.sessionId = s.sessionId; }
    return true;
  }
}

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Req>().user);
