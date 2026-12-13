import { Global, Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { OtpService } from './otp.service.js';
import { AdminGuard, AuthGuard, OptionalAuthGuard } from './session.guard.js';
import { SessionService } from './session.service.js';
import { TurnstileService } from './turnstile.service.js';

@Global()
@Module({
  controllers: [AuthController],
  providers: [AuthService, OtpService, SessionService, TurnstileService, AuthGuard, OptionalAuthGuard, AdminGuard],
  exports: [SessionService, AuthGuard, OptionalAuthGuard, AdminGuard, TurnstileService, OtpService]
})
export class AuthModule {}
