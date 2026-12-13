import { Body, Controller, Get, Header, HttpCode, HttpStatus, Param, Post, Put, Query, Req as R, UseGuards } from '@nestjs/common';
import { AdminStatusBody, AdminUserQuery } from '@superme/shared';
import type { z } from 'zod';
import { AdminGuard } from '../auth/session.guard.js';
import { clientIp, Req } from '../common/request.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { AdminService } from './admin.service.js';

const actor = (req: Req) => ({ id: req.user!.id, ip: clientIp(req) });

/**
 * Admin API. Every route: admin role + a sign-in from the last 12 hours (AdminGuard), never cached, audited.
 * State changes go through the same CSRF origin check as every other POST/PUT (app.ts).
 */
@Controller('admin')
@UseGuards(AdminGuard)
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('stats')
  @Header('Cache-Control', 'no-store')
  stats(@R() req: Req) { return this.admin.stats(actor(req)); }

  @Get('users')
  @Header('Cache-Control', 'no-store')
  users(@Query(new ZodPipe(AdminUserQuery)) q: z.infer<typeof AdminUserQuery>, @R() req: Req) { return this.admin.listUsers(actor(req), q); }

  @Get('users/:id')
  @Header('Cache-Control', 'no-store')
  user(@Param('id') id: string, @R() req: Req) { return this.admin.userDetail(actor(req), id); }

  @Put('users/:id/status')
  @Header('Cache-Control', 'no-store')
  status(@Param('id') id: string, @Body(new ZodPipe(AdminStatusBody)) b: z.infer<typeof AdminStatusBody>, @R() req: Req) {
    return this.admin.setStatus(actor(req), id, b.status, b.reason);
  }

  @Post('users/:id/sign-out')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  signOut(@Param('id') id: string, @R() req: Req) { return this.admin.revokeSessions(actor(req), id); }
}
