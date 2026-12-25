import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { OutboxService, type OutboxJob } from '../outbox/outbox.service.js';
import { backoffSeconds } from './backoff.js';
import { HttpQueueClient, type QueueReply, type QueueTask } from './queue.client.js';

/** Больше таймаута очереди. После падения worker доставка продолжится не позже этого срока. */
const LEASE_SECONDS = 20;

@Injectable()
export class DeliveryJob {
  private readonly logger = new Logger(DeliveryJob.name);

  constructor(
    private readonly db: DataSource,
    private readonly outbox: OutboxService,
    private readonly queue: HttpQueueClient,
  ) {}

  /** Одна попытка доставки или исправления маршрута. `false`: заданий сейчас нет. */
  async processNext(): Promise<boolean> {
    const job = await this.outbox.claim(['deliver', 'reroute'], LEASE_SECONDS);
    if (!job) return false;
    try {
      const startedAt = new Date();
      const reply = await this.send(job); // вне транзакции
      await this.save(job, startedAt, reply);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Неизвестная ошибка';
      this.logger.error(`Доставка заявки ${job.requestId}: ${message}`);
      await this.outbox.retryLater(
        this.db.manager,
        job,
        'internal_error',
        backoffSeconds(job.attempts),
      );
    }
    return true;
  }

  private async send(job: OutboxJob): Promise<QueueReply> {
    const service = job.payload.route;
    if (!service) throw new Error('В задании не указана служба');
    if (job.kind === 'reroute') return this.queue.changeService(job.requestId, service);
    const [request] = await this.db.query<Omit<QueueTask, 'service'>[]>(
      `SELECT r.number AS "requestNumber", c.name AS clinic, r.text
       FROM app.requests r JOIN app.clinics c ON c.id = r.clinic_id WHERE r.id = $1`,
      [job.requestId],
    );
    return this.queue.submit(job.requestId, { ...request!, service });
  }

  private async save(job: OutboxJob, startedAt: Date, reply: QueueReply): Promise<void> {
    await this.db.transaction(async (manager) => {
      // Попытка была, даже если lease уже истёк и итог запишет другой worker.
      await manager.query(
        `INSERT INTO app.delivery_attempts (outbox_id, attempt, started_at, duration_ms, http_status, error)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          job.id,
          job.attempts,
          startedAt,
          Date.now() - startedAt.getTime(),
          reply.httpStatus,
          reply.error,
        ],
      );
      const error = reply.error ?? '';
      if (reply.result === 'accepted') await this.outbox.complete(manager, job);
      else if (reply.result === 'rejected') await this.outbox.fail(manager, job, error);
      else await this.outbox.retryLater(manager, job, error, backoffSeconds(job.attempts));
    });
  }
}
