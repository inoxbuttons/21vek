import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import type { User } from '../auth/user.entity.js';
import type {
  ClarificationRequest,
  CreateRequest,
  DecisionRequest,
  DeliveryAttempt,
  ListRequests,
  ReceivedEvent,
  RequestCard,
  RequestPage,
  RequestView,
  RerouteRequest,
  UndeliveredByClinic,
} from './requests.dto.js';
import { normalizeText, SAME_TEXT_HOURS } from './same-text.js';
import { applyRoute, audit, enqueueTriage } from './transitions.js';

/** Состояние доставки выводится из outbox: в самой заявке его нет, чтобы не путать с регистрацией. */
const SELECT_REQUEST = `
  SELECT r.id, r.number, r.event_id AS "eventId", r.text, r.status, r.route,
         r.decided_by AS "decidedBy", r.reply_text AS "replyText", r.revision,
         json_build_object('code', c.code, 'name', c.name) AS clinic,
         COALESCE(CASE d.status WHEN 'done' THEN 'delivered' ELSE d.status END, 'not_queued') AS delivery,
         (SELECT CASE o.status WHEN 'done' THEN 'delivered' ELSE o.status END
          FROM app.outbox o WHERE o.request_id = r.id AND o.kind = 'reroute'
          -- Отклонённое исправление держит все следующие, поэтому показываем его первым.
          ORDER BY o.status = 'failed' DESC, o.id DESC LIMIT 1) AS reroute,
         (SELECT json_build_object(
                   'route', t.route, 'confidence', t.confidence, 'score', t.score,
                   'replyDraft', t.reply_draft, 'reason', t.reason, 'source', t.source,
                   'model', t.model, 'fallbackReason', t.fallback_reason,
                   'handoffReason', t.handoff_reason)
          FROM app.triage_results t
          -- Новый разбор ещё не готов: прежний результат к заявке уже не относится.
          WHERE t.request_id = r.id AND r.status <> 'registered'
          ORDER BY t.revision DESC LIMIT 1) AS triage,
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

type LockedRequest = Pick<RequestView, 'status' | 'revision' | 'route'>;

const REROUTED_REPLY = {
  it: 'Маршрут исправлен: заявку выполнит ИТ-служба.',
  facilities: 'Маршрут исправлен: заявку выполнит служба эксплуатации.',
};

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
      if (!event.eventId) {
        const same = await this.findSameText(manager, clinic.id, event.text);
        // После подтверждения «другой случай» повтор того же запроса найдёт уже новую заявку.
        if (same && same.id !== event.notDuplicateOf) {
          await audit(manager, same.id, user.id, 'duplicate_received', { matchedBy: 'text' });
          return { route: 'already_accepted', request: same };
        }
      }
      const eventId = event.eventId ?? `FORM-${randomUUID()}`;
      // Дубль отсекает UNIQUE (clinic_id, event_id). Параллельный повтор ждёт здесь чужого commit.
      const [created] = await manager.query<{ id: string; revision: number }[]>(
        `INSERT INTO app.requests (event_id, clinic_id, created_by, text) VALUES ($1, $2, $3, $4)
         ON CONFLICT (clinic_id, event_id) DO NOTHING
         RETURNING id, revision`,
        [eventId, clinic.id, user.id, event.text],
      );
      if (!created) {
        return this.acceptRepeat(manager, user.id, clinic.id, eventId, event.text);
      }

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
  async get(user: User, id: string): Promise<RequestCard> {
    const [request] = await this.db.query<RequestView[]>(
      `${SELECT_REQUEST} WHERE r.id = $1 AND ($2::int IS NULL OR r.clinic_id = $2)`,
      [id, clinicScope(user)],
    );
    if (!request) throw new NotFoundException('Заявка не найдена');
    // При долгом отказе очереди попыток может накопиться много, показываем последние.
    const attempts = await this.db.query<DeliveryAttempt[]>(
      `SELECT o.kind, a.attempt, a.started_at AS "startedAt", a.duration_ms AS "durationMs",
              a.http_status AS "httpStatus", a.error
       FROM app.delivery_attempts a JOIN app.outbox o ON o.id = a.outbox_id
       WHERE o.request_id = $1 ORDER BY a.started_at DESC LIMIT 20`,
      [id],
    );
    return { ...request, attempts };
  }

  async decide(user: User, id: string, decision: DecisionRequest): Promise<RequestCard> {
    await this.db.transaction(async (manager) => {
      await this.lock(manager, user, id, 'awaiting_decision', decision.revision);
      await applyRoute(manager, { requestId: id, ...decision, dispatcherId: user.id });
    });
    return this.get(user, id);
  }

  /** Ответ заявителя начинает новую revision: заявка разбирается заново вместе с ответом. */
  async answer(user: User, id: string, body: ClarificationRequest): Promise<RequestCard> {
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

  /** Меняет службу у той же задачи очереди. Новое задание уйдёт строго после доставки. */
  async reroute(user: User, id: string, body: RerouteRequest): Promise<RequestCard> {
    await this.db.transaction(async (manager) => {
      const { route: from } = await this.lock(manager, user, id, 'confirmed', body.revision);
      if (from === body.route) throw new ConflictException('Заявка уже назначена этой службе');
      const revision = body.revision + 1;
      await manager.query(
        `UPDATE app.requests
         SET route = $2, decided_by = 'dispatcher', reply_text = $3, revision = $4, updated_at = now()
         WHERE id = $1`,
        [id, body.route, REROUTED_REPLY[body.route], revision],
      );
      await manager.query(
        `INSERT INTO app.outbox (request_id, kind, revision, payload) VALUES ($1, 'reroute', $2, $3)`,
        [id, revision, { route: body.route }],
      );
      const details = { from, to: body.route, reason: body.reason };
      await audit(manager, id, user.id, 'rerouted', details);
    });
    return this.get(user, id);
  }

  /** Возвращает отклонённое задание в работу. Ключ прежний, поэтому второй задачи не будет. */
  async retryDelivery(user: User, id: string): Promise<RequestCard> {
    await this.get(user, id);
    await this.db.transaction(async (manager) => {
      const [, updated] = await manager.query<[unknown[], number]>(
        `UPDATE app.outbox SET status = 'pending', next_attempt_at = now()
         WHERE request_id = $1 AND kind IN ('deliver', 'reroute') AND status = 'failed'`,
        [id],
      );
      if (updated === 0) throw new ConflictException('Нет отклонённой доставки для повтора');
      await audit(manager, id, user.id, 'delivery_retried');
    });
    return this.get(user, id);
  }

  /** Тот же запрос, что в sql/undelivered_by_clinic.sql, с ограничением по клинике. */
  undelivered(user: User): Promise<UndeliveredByClinic[]> {
    return this.db.query<UndeliveredByClinic[]>(
      `SELECT c.name AS clinic,
              count(r.id)::int AS "registeredNotDelivered",
              count(r.id) FILTER (WHERE o.id IS NOT NULL)::int AS "waitingForQueue",
              count(r.id) FILTER (WHERE r.id IS NOT NULL AND o.id IS NULL)::int
                AS "waitingForPeopleOrTriage"
       FROM app.clinics c
       LEFT JOIN app.requests r
         ON r.clinic_id = c.id
        AND NOT EXISTS (SELECT 1 FROM app.outbox d
                        WHERE d.request_id = r.id AND d.kind = 'deliver' AND d.status = 'done')
       LEFT JOIN app.outbox o ON o.request_id = r.id AND o.kind = 'deliver'
       WHERE $1::int IS NULL OR c.id = $1
       GROUP BY c.id, c.name
       ORDER BY c.name`,
      [clinicScope(user)],
    );
  }

  /** Блокирует заявку до конца транзакции: из двух одновременных решений пройдёт одно. */
  private async lock(
    manager: EntityManager,
    user: User,
    id: string,
    status: RequestView['status'],
    revision: number,
  ): Promise<LockedRequest> {
    const [current] = await manager.query<LockedRequest[]>(
      `SELECT status, revision, route FROM app.requests
       WHERE id = $1 AND ($2::int IS NULL OR clinic_id = $2) FOR UPDATE`,
      [id, clinicScope(user)],
    );
    if (!current) throw new NotFoundException('Заявка не найдена');
    if (current.status !== status || current.revision !== revision) {
      throw new ConflictException('Заявка уже изменилась, обновите карточку');
    }
    return current;
  }

  /** Последняя заявка клиники с таким же текстом. Блокировка ставит заявки из форм одной клиники в очередь. */
  private async findSameText(
    manager: EntityManager,
    clinicId: number,
    text: string,
  ): Promise<RequestView | undefined> {
    // Без неё две одновременные отправки не увидели бы друг друга. Снимается сама в конце транзакции.
    await manager.query(`SELECT pg_advisory_xact_lock(hashtext('request_form'), $1)`, [clinicId]);
    const recent = await manager.query<RequestView[]>(
      `${SELECT_REQUEST}
       WHERE r.clinic_id = $1 AND r.created_at > now() - make_interval(hours => $2)
       ORDER BY r.number DESC`,
      [clinicId, SAME_TEXT_HOURS],
    );
    const wanted = normalizeText(text);
    return recent.find((request) => normalizeText(request.text) === wanted);
  }

  private async acceptRepeat(
    manager: EntityManager,
    actorId: number,
    clinicId: number,
    eventId: string,
    text: string,
  ): Promise<ReceivedEvent> {
    const [request] = await manager.query<RequestView[]>(
      `${SELECT_REQUEST} WHERE r.clinic_id = $1 AND r.event_id = $2`,
      [clinicId, eventId],
    );
    if (request!.text !== text) {
      throw new ConflictException('Событие с этим ID уже принято с другим текстом');
    }
    await audit(manager, request!.id, actorId, 'duplicate_received', { matchedBy: 'event_id' });
    return { route: 'already_accepted', request: request! };
  }
}
