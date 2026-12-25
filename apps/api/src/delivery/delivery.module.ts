import { Module } from '@nestjs/common';
import { OutboxService } from '../outbox/outbox.service.js';
import { DeliveryJob } from './delivery.job.js';
import { HttpQueueClient } from './queue.client.js';

@Module({ providers: [OutboxService, HttpQueueClient, DeliveryJob], exports: [DeliveryJob] })
export class DeliveryModule {}
