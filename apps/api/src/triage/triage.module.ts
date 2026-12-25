import { Module } from '@nestjs/common';
import { OutboxService } from '../outbox/outbox.service.js';
import { OllamaTriageProvider } from './ollama.provider.js';
import { SimulatorTriageProvider } from './simulator.provider.js';
import { TriageJob } from './triage.job.js';
import { TriageService } from './triage.service.js';

@Module({
  providers: [
    OutboxService,
    OllamaTriageProvider,
    SimulatorTriageProvider,
    TriageService,
    TriageJob,
  ],
  exports: [TriageJob],
})
export class TriageModule {}
