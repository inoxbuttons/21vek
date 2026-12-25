import type { EntityManager } from 'typeorm';
import type { Route } from '../triage/triage.types.js';

/** Общие для API и worker изменения заявки. Вызываются только внутри открытой транзакции. */

export type AuditAction =
  | 'registered'
  | 'duplicate_received'
  | 'triaged'
  | 'route_decided'
  | 'clarification_answered'
  | 'rerouted'
  | 'delivery_retried';

export async function audit(
  manager: EntityManager,
  requestId: string,
  actorId: number | null,
  action: AuditAction,
  details: Record<string, unknown> = {},
): Promise<void> {
  await manager.query(
    'INSERT INTO app.audit_log (request_id, actor_id, action, details) VALUES ($1, $2, $3, $4)',
    [requestId, actorId, action, details],
  );
}

export async function enqueueTriage(
  manager: EntityManager,
  requestId: string,
  revision: number,
): Promise<void> {
  await manager.query(
    `INSERT INTO app.outbox (request_id, kind, revision) VALUES ($1, 'triage', $2)`,
    [requestId, revision],
  );
}

export interface RouteDecision {
  requestId: string;
  revision: number;
  route: Route;
  replyText: string;
  /** Сотрудник, выбравший маршрут. `null`: маршрут применён автоматически. */
  dispatcherId: number | null;
}

/** Применяет маршрут: вопрос заявителю или задание на доставку. Строка заявки уже заблокирована. */
export async function applyRoute(manager: EntityManager, decision: RouteDecision): Promise<void> {
  const { requestId, revision, route, replyText, dispatcherId } = decision;
  const asksApplicant = route === 'clarification';
  await manager.query(
    `UPDATE app.requests
     SET status = $2, route = $3, decided_by = $4, reply_text = $5, updated_at = now()
     WHERE id = $1`,
    [
      requestId,
      asksApplicant ? 'needs_clarification' : 'confirmed',
      route,
      dispatcherId === null ? 'auto' : 'dispatcher',
      replyText,
    ],
  );
  if (asksApplicant) {
    await manager.query(
      'INSERT INTO app.clarifications (request_id, revision, question) VALUES ($1, $2, $3)',
      [requestId, revision, replyText],
    );
  } else {
    await manager.query(
      `INSERT INTO app.outbox (request_id, kind, revision, payload) VALUES ($1, 'deliver', $2, $3)`,
      [requestId, revision, { route }],
    );
  }
  await audit(manager, requestId, dispatcherId, 'route_decided', { route, revision });
}
