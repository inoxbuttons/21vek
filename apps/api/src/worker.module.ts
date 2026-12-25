import { Module } from '@nestjs/common';
import { InfrastructureModule } from './common/infrastructure.module.js';
import { HealthModule } from './health/health.module.js';

@Module({ imports: [InfrastructureModule, HealthModule] })
export class WorkerModule {}
