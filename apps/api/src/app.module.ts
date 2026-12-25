import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { InfrastructureModule } from './common/infrastructure.module.js';
import { DemoController } from './demo/demo.controller.js';
import { HealthModule } from './health/health.module.js';
import { RequestsModule } from './requests/requests.module.js';

@Module({
  imports: [InfrastructureModule, AuthModule, HealthModule, RequestsModule],
  controllers: [DemoController],
})
export class AppModule {}
