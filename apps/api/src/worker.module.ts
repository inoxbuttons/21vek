import { Module } from '@nestjs/common';
import { InfrastructureModule } from './common/infrastructure.module.js';
import { DeliveryModule } from './delivery/delivery.module.js';
import { HealthModule } from './health/health.module.js';
import { TriageModule } from './triage/triage.module.js';
import { WorkerLoop } from './worker.loop.js';

@Module({
  imports: [InfrastructureModule, HealthModule, TriageModule, DeliveryModule],
  providers: [WorkerLoop],
})
export class WorkerModule {}
