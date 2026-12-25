import { Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import type { Service } from '../triage/triage.types.js';

export type JobKind = 'triage' | 'deliver' | 'reroute';

export interface OutboxJob {
  id: string;
  requestId: string;
  kind: JobKind;
  revision: number;
  payload: { route?: Service };
  /** Номер текущей попытки, с единицы. */
  attempts: number;
  leaseToken: string;
}

@Injectable()
export class OutboxService {
  constructor(private readonly db: DataSource) {}

  /**
   * Берёт одно задание на время lease. Один UPDATE и есть короткая транзакция:
   * внешний вызов идёт уже после неё. Если worker упадёт, задание освободится само.
   * Lease должен быть больше таймаута вызова, иначе живое задание заберёт другой worker.
   */
  async claim(kinds: JobKind[], leaseSeconds: number): Promise<OutboxJob | null> {
    // Для UPDATE TypeORM возвращает пару [строки, количество].
    const [jobs] = await this.db.query<[OutboxJob[], number]>(
      `UPDATE app.outbox
       SET lease_until = now() + make_interval(secs => $2), lease_token = gen_random_uuid(),
           attempts = attempts + 1
       WHERE id = (
         SELECT o.id FROM app.outbox o
         WHERE o.kind = ANY($1) AND o.status = 'pending' AND o.next_attempt_at <= now()
           AND (o.lease_until IS NULL OR o.lease_until < now())
           -- Задания одной заявки идут строго по порядку.
           AND NOT EXISTS (SELECT 1 FROM app.outbox earlier
                           WHERE earlier.request_id = o.request_id AND earlier.id < o.id
                             AND earlier.status <> 'done')
         ORDER BY o.next_attempt_at, o.id
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       RETURNING id, request_id AS "requestId", kind, revision, payload, attempts,
                 lease_token AS "leaseToken"`,
      [kinds, leaseSeconds],
    );
    return jobs[0] ?? null;
  }

  /** `false`: lease истёк и задание уже у другого worker, свой результат надо отбросить. */
  async complete(manager: EntityManager, job: OutboxJob): Promise<boolean> {
    const [, updated] = await manager.query<[unknown[], number]>(
      `UPDATE app.outbox
       SET status = 'done', done_at = now(), lease_until = NULL, lease_token = NULL, last_error = NULL
       WHERE id = $1 AND lease_token = $2`,
      [job.id, job.leaseToken],
    );
    return updated === 1;
  }

  async retryLater(
    manager: EntityManager,
    job: OutboxJob,
    error: string,
    delaySeconds: number,
  ): Promise<void> {
    await manager.query(
      `UPDATE app.outbox
       SET next_attempt_at = now() + make_interval(secs => $3), last_error = $4,
           lease_until = NULL, lease_token = NULL
       WHERE id = $1 AND lease_token = $2`,
      [job.id, job.leaseToken, delaySeconds, error],
    );
  }

  /** Повтор не поможет: дальше решает диспетчер. */
  async fail(manager: EntityManager, job: OutboxJob, error: string): Promise<void> {
    await manager.query(
      `UPDATE app.outbox
       SET status = 'failed', last_error = $3, lease_until = NULL, lease_token = NULL
       WHERE id = $1 AND lease_token = $2`,
      [job.id, job.leaseToken, error],
    );
  }
}
