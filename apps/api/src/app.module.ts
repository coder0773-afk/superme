import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.module.js';
import { AuthModule } from './auth/auth.module.js';
import { DraftsModule } from './drafts/drafts.module.js';
import { HealthController } from './health.controller.js';
import { InfraModule } from './infra/infra.module.js';
import { ProfilesModule } from './profiles/profiles.module.js';

@Module({ imports: [InfraModule, AuthModule, DraftsModule, ProfilesModule, AdminModule], controllers: [HealthController] })
export class AppModule {}
