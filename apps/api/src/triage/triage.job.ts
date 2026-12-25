import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import type { Env } from '../config/env.js';
import { OutboxService, type OutboxJob } from '../outbox/outbox.service.js';
import { applyRoute, audit } from '../requests/transitions.js';
import { decide, type Decision, type DecisionSettings } from './decision.js';
import { servicesByKeywords } from './keywords.js';
import { TriageService, type TriageOutcome } from './triage.service.js';
import type { TriageInput } from './triage.types.js';

const RETRY_SECONDS = 10;
/** Больше наибольшего таймаута модели (80 с). */
export const TRIAGE_LEASE_SECONDS = 90;

@Injectable()
export class TriageJob {
  private readonly logger = new Logger(TriageJob.name);
  private readonly settings: DecisionSettings;

  constructor(
    config: ConfigService<Env, true>,
    private readonly db: DataSource,
    private readonly outbox: OutboxService,
    private readonly triage: TriageService,
  ) {
    this.settings = {
      autoDispatchEnabled: config.get('AUTO_DISPATCH_ENABLED', { infer: true }),
      minScore: config.get('AUTO_DISPATCH_MIN_SCORE', { infer: true }),
    };
  }

  /** Разбирает одну заявку. `false`: заданий сейчас нет. */
  async processNext(): Promise<boolean> {
    const job = await this.outbox.claim(['triage'], TRIAGE_LEASE_SECONDS);
    if (!job) return false;
    try {
      const input = await this.loadInput(job.requestId);
      const outcome = await this.triage.classify(input); // вне транзакции
      const decision = decide(
        {
          ...outcome,
          keywordServices: servicesByKeywords(input),
          answeredClarifications: input.clarifications.length,
        },
        this.settings,
      );
      await this.save(job, outcome, decision);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Неизвестная ошибка';
      this.logger.error(`Разбор заявки ${job.requestId}: ${message}`);
      await this.outbox.retryLater(this.db.manager, job, message, RETRY_SECONDS);
    }
    return true;
  }

  private async loadInput(requestId: string): Promise<TriageInput> {
    const [input] = await this.db.query<TriageInput[]>(
      `SELECT r.text,
              COALESCE((SELECT json_agg(json_build_object('question', c.question, 'answer', c.answer)
                                        ORDER BY c.revision)
                        FROM app.clarifications c
                        WHERE c.request_id = r.id AND c.answer IS NOT NULL), '[]') AS clarifications
       FROM app.requests r WHERE r.id = $1`,
      [requestId],
    );
    return input!;
  }

  /** Результат, состояние заявки, следующий шаг и журнал сохраняются вместе или никак. */
  private async save(job: OutboxJob, outcome: TriageOutcome, decision: Decision): Promise<void> {
    const { requestId, revision } = job;
    const { route, replyDraft, source } = outcome;
    const { score, handoffReason } = decision;

    await this.db.transaction(async (manager) => {
      if (!(await this.outbox.complete(manager, job))) return;
      const current = await manager.query<unknown[]>(
        `SELECT 1 FROM app.requests
         WHERE id = $1 AND revision = $2 AND status = 'registered' FOR UPDATE`,
        [requestId, revision],
      );
      if (current.length === 0) return;

      await manager.query(
        `INSERT INTO app.triage_results (request_id, revision, route, confidence, score, reply_draft,
                                         reason, source, model, fallback_reason, duration_ms, handoff_reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          requestId,
          revision,
          route,
          outcome.confidence,
          score,
          replyDraft,
          outcome.reason,
          source,
          outcome.model,
          outcome.fallbackReason,
          outcome.durationMs,
          handoffReason,
        ],
      );
      await audit(manager, requestId, null, 'triaged', {
        revision,
        route,
        score,
        source,
        handoffReason,
      });

      if (handoffReason) {
        await manager.query(
          `UPDATE app.requests SET status = 'awaiting_decision', updated_at = now() WHERE id = $1`,
          [requestId],
        );
      } else {
        await applyRoute(manager, {
          requestId,
          revision,
          route,
          replyText: replyDraft,
          dispatcherId: null,
        });
      }
    });
  }
}
