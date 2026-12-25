import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import type { User } from '../auth/user.entity.js';
import type {
  ClarificationRequest,
  CreateRequest,
  DecisionRequest,
  ListRequests,
  ReceivedEvent,
  RequestPage,
  RequestView,
} from './requests.dto.js';
import { applyRoute, audit, enqueueTriage } from './transitions.js';

/** Состояние доставки выводится из outbox: в самой заявке его нет, чтобы не путать с регистрацией. */
const SELECT_REQUEST = `
  SELECT r.id, r.number, r.event_id AS "eventId", r.text, r.status, r.route,
         r.decided_by AS "decidedBy", r.reply_text AS "replyText", r.revision,
         json_build_object('code', c.code, 'name', c.name) AS clinic,
         COALESCE(CASE d.status WHEN 'done' THEN 'delivered' ELSE d.status END, 'not_queued') AS delivery,
         (SELECT json_build_object(
                   'route', t.route, 'confidence', t.confidence, 'score', t.score,
                   'replyDraft', t.reply_draft, 'reason', t.reason, 'source', t.source,
                   'model', t.model, 'fallbackReason', t.fallback_reason,
                   'handoffReason', t.handoff_reason)
          FROM app.triage_results t
          WHERE t.request_id = r.id AND t.revision = r.revision) AS triage,
         COALESCE((SELECT json_agg(json_build_object('revision', q.revision, 'question', q.question,
                                                     'answer', q.answer) ORDER BY q.revision)
                   FROM app.clarifications q WHERE q.request_id = r.id), '[]') AS clarifications,
         r.created_at AS "createdAt", r.updated_at AS "updatedAt"
  FROM app.requests r
  JOIN app.clinics c ON c.id = r.clinic_id
  LEFT JOIN app.outbox d ON d.request_id = r.id AND d.kind = 'deliver'`;

/** Клиника, которой ограничен пользователь. `null`: видны все, так бывает только у диспетчера. */
function clinicScope(user: User): number | null {
  if (user.role === 'dispatcher') return null;
  if (!user.clinic) throw new ForbiddenException('Учётная запись не привязана к клинике');
  return user.clinic.id;
}

@Injectable()
export class RequestsService {
  constructor(private readonly db: DataSource) {}

  /** Возвращает результат только после commit: до этого подтверждать приём нельзя. */
  async receive(user: User, event: CreateRequest): Promise<ReceivedEvent> {
    const { clinic } = user;
    if (clinic?.code !== event.clinic) {
      throw new ForbiddenException('Заявку можно подать только от своей клиники');
    }

    return this.db.transaction(async (manager) => {
      // Дубль отсекает UNIQUE (clinic_id, event_id). Параллельный повтор ждёт здесь чужого commit.
      const [created] = await manager.query<{ id: string; revision: number }[]>(
        `INSERT INTO app.requests (event_id, clinic_id, created_by, text) VALUES ($1, $2, $3, $4)
         ON CONFLICT (clinic_id, event_id) DO NOTHING
         RETURNING id, revision`,
        [event.eventId, clinic.id, user.id, event.text],
      );
      if (!created) return this.acceptRepeat(manager, user.id, clinic.id, event);

      await enqueueTriage(manager, created.id, created.revision);
      await audit(manager, created.id, user.id, 'registered');
      const [request] = await manager.query<RequestView[]>(`${SELECT_REQUEST} WHERE r.id = $1`, [
        created.id,
      ]);
      return { route: null, request: request! };
    });
  }

  async list(user: User, filter: ListRequests): Promise<RequestPage> {
    // Доступ и фильтры проверяет сама БД, чужие строки не покидают её.
    const where = `
      WHERE ($1::int IS NULL OR r.clinic_id = $1)
        AND ($2::text IS NULL OR c.code = $2)
        AND ($3::text IS NULL OR r.status = $3)`;
    const params = [clinicScope(user), filter.clinic ?? null, filter.status ?? null];
    const { page, pageSize } = filter;

    const items = await this.db.query<RequestView[]>(
      `${SELECT_REQUEST} ${where} ORDER BY r.number DESC LIMIT $4 OFFSET $5`,
      [...params, pageSize, (page - 1) * pageSize],
    );
    const [count] = await this.db.query<{ total: number }[]>(
      `SELECT count(*)::int AS total
       FROM app.requests r JOIN app.clinics c ON c.id = r.clinic_id ${where}`,
      params,
    );
    return { items, page, pageSize, total: count!.total };
  }

  /** Чужая заявка неотличима от несуществующей: `404` не раскрывает, что она есть. */
  async get(user: User, id: string): Promise<RequestView> {
    const [request] = await this.db.query<RequestView[]>(
      `${SELECT_REQUEST} WHERE r.id = $1 AND ($2::int IS NULL OR r.clinic_id = $2)`,
      [id, clinicScope(user)],
    );
    if (!request) throw new NotFoundException('Заявка не найдена');
    return request;
  }

  async decide(user: User, id: string, decision: DecisionRequest): Promise<RequestView> {
    await this.db.transaction(async (manager) => {
      await this.lock(manager, user, id, 'awaiting_decision', decision.revision);
      await applyRoute(manager, { requestId: id, ...decision, dispatcherId: user.id });
    });
    return this.get(user, id);
  }

  /** Ответ заявителя начинает новую revision: заявка разбирается заново вместе с ответом. */
  async answer(user: User, id: string, body: ClarificationRequest): Promise<RequestView> {
    await this.db.transaction(async (manager) => {
      await this.lock(manager, user, id, 'needs_clarification', body.revision);
      await manager.query(
        `UPDATE app.clarifications SET answer = $3, answered_by = $4, answered_at = now()
         WHERE request_id = $1 AND revision = $2`,
        [id, body.revision, body.answer, user.id],
      );
      await manager.query(
        `UPDATE app.requests
         SET status = 'registered', route = NULL, decided_by = NULL, reply_text = NULL,
             revision = revision + 1, updated_at = now()
         WHERE id = $1`,
        [id],
      );
      await enqueueTriage(manager, id, body.revision + 1);
      await audit(manager, id, user.id, 'clarification_answered', { revision: body.revision });
    });
    return this.get(user, id);
  }

  /** Блокирует заявку до конца транзакции: из двух одновременных решений пройдёт одно. */
  private async lock(
    manager: EntityManager,
    user: User,
    id: string,
    status: RequestView['status'],
    revision: number,
  ): Promise<void> {
    const [current] = await manager.query<Pick<RequestView, 'status' | 'revision'>[]>(
      `SELECT status, revision FROM app.requests
       WHERE id = $1 AND ($2::int IS NULL OR clinic_id = $2) FOR UPDATE`,
      [id, clinicScope(user)],
    );
    if (!current) throw new NotFoundException('Заявка не найдена');
    if (current.status !== status || current.revision !== revision) {
      throw new ConflictException('Заявка уже изменилась, обновите карточку');
    }
  }

  private async acceptRepeat(
    manager: EntityManager,
    actorId: number,
    clinicId: number,
    event: CreateRequest,
  ): Promise<ReceivedEvent> {
    const [request] = await manager.query<RequestView[]>(
      `${SELECT_REQUEST} WHERE r.clinic_id = $1 AND r.event_id = $2`,
      [clinicId, event.eventId],
    );
    if (request!.text !== event.text) {
      throw new ConflictException('Событие с этим ID уже принято с другим текстом');
    }
    await audit(manager, request!.id, actorId, 'duplicate_received');
    return { route: 'already_accepted', request: request! };
  }
}
