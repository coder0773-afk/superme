import { Module } from '@nestjs/common';
import { MeController, PublicController } from './profiles.controller.js';
import { ProfilesService } from './profiles.service.js';

@Module({ controllers: [MeController, PublicController], providers: [ProfilesService] })
export class ProfilesModule {}
