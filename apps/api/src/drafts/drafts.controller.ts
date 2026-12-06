import { Body, Controller, Get, Param, Post, Put, Req as R, Res as S, UseGuards } from '@nestjs/common';
import { DraftCreateBody, DraftRefineBody, DraftUpdateBody } from '@superme/shared';
import { z } from 'zod';
import { OptionalAuthGuard } from '../auth/session.guard.js';
import { TurnstileService } from '../auth/turnstile.service.js';
import { ANON_COOKIE, setAnonCookie } from '../common/cookies.js';
import { newToken } from '../common/crypto.js';
import { clientIp, Req, Res } from '../common/request.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { DraftsService, Owner, toDto } from './drafts.service.js';

const CreateBody = DraftCreateBody.extend({ turnstileToken: z.string().max(2048).optional() });

/** Drafts work before sign-up: an anonymous browser owns its drafts through an HTTP-only cookie. */
@Controller('drafts')
@UseGuards(OptionalAuthGuard)
export class DraftsController {
  constructor(private readonly drafts: DraftsService, private readonly turnstile: TurnstileService) {}

  private owner(req: Req, res?: Res): Owner {
    if (req.user) return { userId: req.user.id };
    let anon = req.cookies?.[ANON_COOKIE];
    if ((!anon || anon.length > 100) && res) { anon = newToken(); setAnonCookie(res, anon); }
    return { anonToken: anon };
  }

  @Post()
  async create(@Body(new ZodPipe(CreateBody)) body: z.infer<typeof CreateBody>, @R() req: Req, @S({ passthrough: true }) res: Res) {
    // Anonymous drafts cost a model call and their cookie identity is disposable, so they need a bot check (SM-005).
    // Signed-in users are already limited per account.
    if (!req.user) await this.turnstile.check(body.turnstileToken, clientIp(req), 'draft');
    return this.drafts.create(this.owner(req, res), body.story, body.focus, clientIp(req));
  }

  @Get(':id')
  async get(@Param('id') id: string, @R() req: Req) {
    return toDto(await this.drafts.get(this.owner(req), id));
  }

  @Post(':id/refine')
  refine(@Param('id') id: string, @Body(new ZodPipe(DraftRefineBody)) body: z.infer<typeof DraftRefineBody>, @R() req: Req) {
    return this.drafts.refine(this.owner(req), id, body.instruction);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body(new ZodPipe(DraftUpdateBody)) body: z.infer<typeof DraftUpdateBody>, @R() req: Req) {
    return this.drafts.update(this.owner(req), id, body.content);
  }
}
