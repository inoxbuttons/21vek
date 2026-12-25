import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { InfrastructureModule } from './common/infrastructure.module.js';
import { HealthModule } from './health/health.module.js';

@Module({ imports: [InfrastructureModule, AuthModule, HealthModule] })
export class AppModule {}
