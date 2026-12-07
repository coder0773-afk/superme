import { Global, Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { OtpService } from './otp.service.js';
import { AuthGuard, OptionalAuthGuard } from './session.guard.js';
import { SessionService } from './session.service.js';
import { TurnstileService } from './turnstile.service.js';

@Global()
@Module({
  controllers: [AuthController],
  providers: [AuthService, OtpService, SessionService, TurnstileService, AuthGuard, OptionalAuthGuard],
  exports: [SessionService, AuthGuard, OptionalAuthGuard, TurnstileService, OtpService]
})
export class AuthModule {}
