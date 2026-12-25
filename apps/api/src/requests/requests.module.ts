import { Module } from '@nestjs/common';
import { RequestsController } from './requests.controller.js';
import { StatsController } from './stats.controller.js';
import { RequestsService } from './requests.service.js';

@Module({ controllers: [RequestsController, StatsController], providers: [RequestsService] })
export class RequestsModule {}
