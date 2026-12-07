import { Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, Post, Put, Req as R, Res as S, UseGuards } from '@nestjs/common';
import { OtpVerifyBody, PrivacyBody, PrivacyModeSchema, ProfileUpdateBody } from '@superme/shared';
import { z } from 'zod';
import { OtpService } from '../auth/otp.service.js';
import { AuthGuard } from '../auth/session.guard.js';
import { clearSessionCookie } from '../common/cookies.js';
import { clientIp, Req, Res } from '../common/request.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { ProfilesService } from './profiles.service.js';

// showAccountEmail: put the verified sign-in email on the profile when the draft has none. Opt-in (SM-009).
// Deleting the account needs a fresh code sent to the account's email (SM-019), not just the session cookie.
const DeleteBody = OtpVerifyBody.pick({ code: true });

const PublishBody = z.object({ draftId: z.string().uuid(), mode: PrivacyModeSchema, showAccountEmail: z.boolean().default(false) });

@Controller('me')
@UseGuards(AuthGuard)
export class MeController {
  constructor(private readonly profiles: ProfilesService, private readonly otp: OtpService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  me(@R() req: Req) { return this.profiles.me(req.user!); }

  @Post('profile/publish')
  @HttpCode(HttpStatus.OK)
  publish(@Body(new ZodPipe(PublishBody)) b: z.infer<typeof PublishBody>, @R() req: Req) {
    return this.profiles.publishFromDraft(req.user!.id, b.draftId, b.mode, b.showAccountEmail ? req.user!.email : '');
  }

  @Put('profile')
  update(@Body(new ZodPipe(ProfileUpdateBody)) b: z.infer<typeof ProfileUpdateBody>, @R() req: Req) {
    return this.profiles.update(req.user!.id, b);
  }

  @Put('profile/mode')
  mode(@Body(new ZodPipe(PrivacyBody)) b: z.infer<typeof PrivacyBody>, @R() req: Req) {
    return this.profiles.setMode(req.user!.id, b.mode);
  }

  @Post('profile/cover/shuffle')
  @HttpCode(HttpStatus.OK)
  shuffle(@R() req: Req) { return this.profiles.shuffleCover(req.user!.id); }

  @Get('export')
  @Header('Cache-Control', 'no-store')
  @Header('Content-Disposition', 'attachment; filename="superme-export.json"')
  export(@R() req: Req) { return this.profiles.export(req.user!.id, clientIp(req)); }

  /** Emails a deletion code to the signed-in account's own address. Same send limits as sign-in codes. */
  @Post('delete/code')
  @HttpCode(HttpStatus.OK)
  async deleteCode(@R() req: Req) {
    const r = await this.otp.send(req.user!.email, clientIp(req), 'delete');
    return { ok: true, ...r };
  }

  @Delete()
  @HttpCode(HttpStatus.OK)
  async remove(@Body(new ZodPipe(DeleteBody)) b: z.infer<typeof DeleteBody>, @R() req: Req, @S({ passthrough: true }) res: Res) {
    // A stolen session alone cannot delete the account: the code proves control of the inbox now (SM-019).
    await this.otp.verify(req.user!.email, b.code, clientIp(req), { purpose: 'delete' });
    await this.profiles.deleteAccount(req.user!.id, clientIp(req));
    clearSessionCookie(res);
    return { ok: true };
  }
}

/** Read-only endpoints the web server calls to render public pages. Cached by the CDN in front of the web app. */
@Controller('public')
export class PublicController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get('profiles/:handle')
  @Header('Cache-Control', 'no-store')
  profile(@Param('handle') handle: string) { return this.profiles.getPublic(handle); }

  /** Visibility check the web tier runs on every origin request for a profile (SM-001). Never cache. */
  @Get('profiles/:handle/meta')
  @Header('Cache-Control', 'no-store')
  meta(@Param('handle') handle: string) { return this.profiles.getPublicMeta(handle); }

  @Get('sitemap')
  sitemap() { return this.profiles.sitemap(); }
}
