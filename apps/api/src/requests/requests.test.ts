import type { INestApplication } from '@nestjs/common';
import type { Server } from 'node:http';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sessionOf, startTestApp } from '../testing/app.js';
import type { ReceivedEvent, RequestPage } from './requests.dto.js';

const E01 = { eventId: 'E01', clinic: 'mhc', text: 'Не печатает принтер регистратуры' };
const E02 = { eventId: 'E02', clinic: 'children', text: 'Протекает кран в подсобке' };

let app: INestApplication<Server>;
let db: DataSource;
let mhc: string;
let children: string;
let dispatcher: string;

beforeAll(async () => {
  app = await startTestApp();
  db = app.get(DataSource);
  mhc = await sessionOf(app, 'admin-mhc');
  children = await sessionOf(app, 'admin-children');
  dispatcher = await sessionOf(app, 'dispatcher');
});
afterAll(() => app.close());
beforeEach(() => db.query('TRUNCATE app.requests CASCADE'));

const post = (cookie: string, body: object) =>
  request(app.getHttpServer()).post('/api/v1/requests').set('Cookie', cookie).send(body);

const get = (cookie: string, path = '') =>
  request(app.getHttpServer()).get(`/api/v1/requests${path}`).set('Cookie', cookie);

async function register(cookie: string, body: object) {
  const response = await post(cookie, body).expect(201);
  return (response.body as ReceivedEvent).request;
}

async function eventIds(cookie: string, query = '') {
  const response = await get(cookie, query).expect(200);
  return (response.body as RequestPage).items.map((item) => item.eventId);
}

async function stored() {
  const [counts] = await db.query<Record<string, number>[]>(`
    SELECT (SELECT count(*)::int FROM app.requests) AS requests,
           (SELECT count(*)::int FROM app.outbox WHERE kind = 'triage') AS triage,
           (SELECT count(*)::int FROM app.outbox) AS outbox,
           (SELECT count(*)::int FROM app.audit_log WHERE action = 'registered') AS registered,
           (SELECT count(*)::int FROM app.audit_log WHERE action = 'duplicate_received') AS duplicates
  `);
  return counts;
}

describe('приём', () => {
  it('E01 дважды: 201, затем 200 с той же заявкой и без второго задания', async () => {
    const first = await post(mhc, E01).expect(201);
    expect(first.body).toMatchObject({
      route: null,
      request: {
        ...E01,
        clinic: { code: 'mhc', name: 'МХЦ' },
        status: 'registered',
        route: null,
        decidedBy: null,
        delivery: 'not_queued',
        revision: 1,
      },
    });
    const { request: original } = first.body as ReceivedEvent;

    // Пробелы по краям не делают текст другим.
    const second = await post(mhc, { ...E01, text: `  ${E01.text}\n` }).expect(200);
    expect(second.body).toEqual({ route: 'already_accepted', request: original });
    expect(await stored()).toEqual({
      requests: 1,
      triage: 1,
      outbox: 1,
      registered: 1,
      duplicates: 1,
    });
  });

  it('20 параллельных E01 дают одну заявку', async () => {
    const responses = await Promise.all(Array.from({ length: 20 }, () => post(mhc, E01)));
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([...Array<number>(19).fill(200), 201]);
    const numbers = responses.map((response) => (response.body as ReceivedEvent).request.number);
    expect(new Set(numbers).size).toBe(1);
    expect(await stored()).toMatchObject({ requests: 1, outbox: 1, duplicates: 19 });
  });

  it('повтор возвращает текущее состояние и собственный маршрут прежней заявки', async () => {
    const { id } = await register(mhc, E01);
    await db.query(
      `UPDATE app.requests SET status = 'needs_clarification', route = 'clarification',
              decided_by = 'auto' WHERE id = $1`,
      [id],
    );
    const repeat = await post(mhc, E01).expect(200);
    expect(repeat.body).toMatchObject({
      route: 'already_accepted',
      request: { id, status: 'needs_clarification', route: 'clarification', decidedBy: 'auto' },
    });
  });

  it('тот же ID с другим текстом: 409, прежняя заявка не меняется', async () => {
    const { id } = await register(mhc, E01);
    const response = await post(mhc, { ...E01, text: 'Не включается монитор' }).expect(409);
    expect(response.body).toMatchObject({ code: 'conflict' });
    expect((await get(mhc, `/${id}`).expect(200)).body).toMatchObject({ text: E01.text });
    expect(await stored()).toMatchObject({ requests: 1, outbox: 1 });
  });

  it('одинаковый ID в разных клиниках: две независимые заявки', async () => {
    await register(mhc, E01);
    await register(children, { ...E01, clinic: 'children' });
    expect(await stored()).toMatchObject({ requests: 2, triage: 2 });
  });

  it('заявка не сохраняется, если не записалось задание на разбор', async () => {
    await db.query(
      `ALTER TABLE app.outbox ADD CONSTRAINT test_broken CHECK (kind <> 'triage') NOT VALID`,
    );
    try {
      await post(mhc, E01).expect(500);
    } finally {
      await db.query('ALTER TABLE app.outbox DROP CONSTRAINT test_broken');
    }
    expect(await stored()).toMatchObject({ requests: 0, outbox: 0, registered: 0 });
    await post(mhc, E01).expect(201);
  });

  it('чужая клиника и диспетчер: 403, без входа: 401', async () => {
    await post(mhc, E02).expect(403);
    await post(mhc, { ...E01, clinic: 'unknown' }).expect(403);
    await post(dispatcher, E01).expect(403);
    await post('', E01).expect(401);
    expect(await stored()).toMatchObject({ requests: 0 });
  });

  it('неверное тело: 400', async () => {
    const invalid = [
      { eventId: 'E01', clinic: 'mhc' },
      { ...E01, text: '   ' },
      { ...E01, text: 'а'.repeat(5001) },
      { ...E01, text: 'ноль\0внутри' },
      { ...E01, eventId: 1 },
    ];
    for (const body of invalid) {
      const response = await post(mhc, body).expect(400);
      expect(response.body).toMatchObject({ code: 'validation_failed' });
    }
  });
});

describe('приём из формы, без ID события', () => {
  const form = { clinic: 'mhc', text: E01.text };

  it('тот же текст: прежняя заявка, регистр и знаки препинания не важны', async () => {
    const original = await register(mhc, form);
    expect(original.eventId).toMatch(/^FORM-/);
    const repeat = await post(mhc, { ...form, text: 'не печатает  ПРИНТЕР регистратуры!' });
    expect(repeat.status).toBe(200);
    expect(repeat.body).toEqual({ route: 'already_accepted', request: original });
    expect(await stored()).toMatchObject({ requests: 1, outbox: 1, duplicates: 1 });
  });

  it('20 одновременных отправок дают одну заявку', async () => {
    const responses = await Promise.all(Array.from({ length: 20 }, () => post(mhc, form)));
    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    expect(await stored()).toMatchObject({ requests: 1, outbox: 1 });
  });

  it('другой случай создаёт новую заявку, повтор подтверждения третью не создаёт', async () => {
    const first = await register(mhc, form);
    const confirmed = { ...form, notDuplicateOf: first.id };
    const second = await register(mhc, confirmed);
    expect(second.id).not.toBe(first.id);
    const repeat = await post(mhc, confirmed).expect(200);
    expect((repeat.body as ReceivedEvent).request.id).toBe(second.id);
    expect(await stored()).toMatchObject({ requests: 2 });
  });

  it('другой текст, другая клиника и прошедшие сутки повтором не считаются', async () => {
    const { id } = await register(mhc, form);
    await register(mhc, { ...form, text: 'Не печатает принтер в кабинете 5' });
    await register(children, { ...form, clinic: 'children' });
    await db.query(
      `UPDATE app.requests SET created_at = now() - interval '25 hours' WHERE id = $1`,
      [id],
    );
    await register(mhc, form);
  });

  it('события с разными ID и одинаковым текстом остаются разными', async () => {
    await register(mhc, E01);
    await register(mhc, { ...E01, eventId: 'E04' });
  });
});

describe('просмотр', () => {
  it('администратор видит только свою клинику, диспетчер все', async () => {
    const own = await register(mhc, E01);
    const foreign = await register(children, E02);

    expect(await eventIds(mhc)).toEqual(['E01']);
    expect(await eventIds(mhc, '?clinic=children')).toEqual([]);
    expect(await eventIds(dispatcher)).toEqual(['E02', 'E01']);
    expect(await eventIds(dispatcher, '?clinic=children')).toEqual(['E02']);

    await get(mhc, `/${own.id}`).expect(200);
    const hidden = await get(mhc, `/${foreign.id}`).expect(404);
    expect(hidden.body).toMatchObject({ code: 'not_found' });
    const card = await get(dispatcher, `/${foreign.id}`).expect(200);
    expect(card.body).toEqual({ ...foreign, attempts: [] });
  });

  it('фильтр по статусу и страницы, новые сверху', async () => {
    for (const eventId of ['P1', 'P2', 'P3']) await register(mhc, { ...E01, eventId });
    await db.query(
      `UPDATE app.requests SET status = 'awaiting_decision' WHERE event_id IN ('P1', 'P2')`,
    );
    expect(await eventIds(mhc, '?status=awaiting_decision')).toEqual(['P2', 'P1']);

    const page = await get(mhc, '?page=2&pageSize=2').expect(200);
    expect(page.body).toMatchObject({ page: 2, pageSize: 2, total: 3 });
    expect((page.body as RequestPage).items.map((item) => item.eventId)).toEqual(['P1']);
  });

  it('состояние доставки берётся из outbox', async () => {
    const { id } = await register(mhc, E01);
    await db.query(
      `INSERT INTO app.outbox (request_id, kind, revision) VALUES ($1, 'deliver', 1)`,
      [id],
    );
    for (const [status, delivery] of [
      ['pending', 'pending'],
      ['failed', 'failed'],
      ['done', 'delivered'],
    ]) {
      await db.query(`UPDATE app.outbox SET status = $1 WHERE kind = 'deliver'`, [status]);
      expect((await get(mhc, `/${id}`).expect(200)).body).toMatchObject({ delivery });
    }
  });

  it('неверные параметры: 400, неизвестная заявка: 404', async () => {
    await get(mhc, '?status=unknown').expect(400);
    await get(mhc, '?page=0').expect(400);
    await get(mhc, '?pageSize=1000').expect(400);
    await get(mhc, '/not-a-uuid').expect(400);
    await get(mhc, '/019b0000-0000-7000-8000-000000000000').expect(404);
    await get('').expect(401);
  });
});

describe('демо-режим', () => {
  it('без DEMO_MODE маршрута нет, администратору он закрыт всегда', async () => {
    const mode = (cookie: string) =>
      request(app.getHttpServer()).get('/api/v1/demo/queue-mode').set('Cookie', cookie);
    await mode(dispatcher).expect(404);
    await mode(mhc).expect(403);
  });
});
