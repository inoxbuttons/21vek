import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ReceivedEvent, RequestCard } from '../requests/requests.dto.js';
import { sessionOf, startTestApp } from '../testing/app.js';
import { TriageJob } from '../triage/triage.job.js';
import { TriageModule } from '../triage/triage.module.js';
import { backoffSeconds } from './backoff.js';
import { DeliveryJob } from './delivery.job.js';
import { DeliveryModule } from './delivery.module.js';
import { classifyStatus } from './queue.client.js';

const E01 = { eventId: 'E01', clinic: 'mhc', text: 'Не печатает принтер регистратуры' };

/** Подставная очередь с хранением по ключу. Настоящий имитатор проверяют его собственные тесты. */
let mode: 'ok' | 'drop' | 'hang' | number;
let calls: { method: string; key: string }[];
let tasks: Map<string, { service: string }>;

let queue: Server;
let app: INestApplication<Server>;
let db: DataSource;
let delivery: DeliveryJob;
let mhc: string;
let dispatcher: string;

beforeAll(async () => {
  queue = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      const created = req.method === 'POST';
      const key = created ? String(req.headers['idempotency-key']) : req.url!.split('/').at(-1)!;
      calls.push({ method: req.method!, key });
      if (mode === 'hang') return;
      if (typeof mode === 'number') return res.writeHead(mode).end();
      if (!created || !tasks.has(key)) tasks.set(key, JSON.parse(body) as { service: string });
      if (mode === 'drop') return res.destroy();
      res.writeHead(created ? 201 : 200).end('{}');
    });
  });
  await new Promise<void>((resolve) => queue.listen(0, '127.0.0.1', resolve));
  process.env.QUEUE_URL = `http://127.0.0.1:${(queue.address() as AddressInfo).port}`;
  process.env.QUEUE_TIMEOUT_MS = '300';
  process.env.TRIAGE_PROVIDER = 'simulator';

  app = await startTestApp({ imports: [TriageModule, DeliveryModule] });
  db = app.get(DataSource);
  delivery = app.get(DeliveryJob);
  mhc = await sessionOf(app, 'admin-mhc');
  dispatcher = await sessionOf(app, 'dispatcher');
});
afterAll(async () => {
  await app.close();
  queue.closeAllConnections();
  queue.close();
});
beforeEach(async () => {
  await db.query('TRUNCATE app.requests CASCADE');
  mode = 'ok';
  calls = [];
  tasks = new Map();
});

const post = (cookie: string, path: string, body: object = {}) =>
  request(app.getHttpServer()).post(`/api/v1${path}`).set('Cookie', cookie).send(body);
const get = (cookie: string, path: string) =>
  request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie).expect(200);

async function register(eventId = 'E01'): Promise<string> {
  const response = await post(mhc, '/requests', { ...E01, eventId }).expect(201);
  return (response.body as ReceivedEvent).request.id;
}

/** Заявка с маршрутом «ИТ», задание на доставку ждёт worker. */
async function confirmed(): Promise<string> {
  const id = await register();
  await app.get(TriageJob).processNext();
  const decision = { route: 'it', replyText: 'Передано в ИТ', revision: 1 };
  await post(dispatcher, `/requests/${id}/decision`, decision).expect(200);
  return id;
}

const card = async (id: string) => (await get(mhc, `/requests/${id}`)).body as RequestCard;
/** Вместо ожидания паузы: срок следующей попытки наступил. */
const skipPause = () => db.query('UPDATE app.outbox SET next_attempt_at = now()');
const reroute = (id: string, body: object = {}) =>
  post(dispatcher, `/requests/${id}/reroute`, {
    route: 'facilities',
    reason: 'Ошибка маршрута',
    revision: 1,
    ...body,
  });

describe('доставка', () => {
  it('принятая очередью заявка доставлена, ключ равен id', async () => {
    const id = await confirmed();
    expect(await delivery.processNext()).toBe(true);
    expect(calls).toEqual([{ method: 'POST', key: id }]);
    expect(tasks.get(id)).toEqual({
      requestNumber: expect.any(Number) as number,
      clinic: 'МХЦ',
      service: 'it',
      text: E01.text,
    });
    expect(await card(id)).toMatchObject({
      delivery: 'delivered',
      reroute: null,
      attempts: [{ kind: 'deliver', attempt: 1, httpStatus: 201, error: null }],
    });
    expect(await delivery.processNext()).toBe(false);
  });

  it.each([
    ['503', 503, { httpStatus: 503, error: 'http_503' }],
    ['таймаут', 'hang' as const, { httpStatus: null, error: 'timeout' }],
    ['обрыв', 'drop' as const, { httpStatus: null, error: 'network' }],
  ])('%s: заявка ждёт и доставляется сама, задача одна', async (_name, failure, attempt) => {
    const id = await confirmed();
    mode = failure;
    await delivery.processNext();
    expect(await card(id)).toMatchObject({
      status: 'confirmed',
      delivery: 'pending',
      attempts: [attempt],
    });
    // Пауза ещё не прошла.
    expect(await delivery.processNext()).toBe(false);

    mode = 'ok';
    await skipPause();
    await delivery.processNext();
    expect(await card(id)).toMatchObject({ delivery: 'delivered' });
    expect(calls.map((call) => call.key)).toEqual([id, id]);
    expect(tasks.size).toBe(1);
  });

  it('worker упал после отправки: после lease повтор с тем же ключом', async () => {
    const id = await confirmed();
    // Задача уже в очереди, а задание осталось за упавшим worker.
    tasks.set(id, { service: 'it' });
    await db.query(
      `UPDATE app.outbox SET attempts = 1, lease_token = gen_random_uuid(),
              lease_until = now() + interval '20 s' WHERE kind = 'deliver'`,
    );
    expect(await delivery.processNext()).toBe(false);
    await db.query(`UPDATE app.outbox SET lease_until = now() - interval '1 s'`);
    expect(await delivery.processNext()).toBe(true);
    expect(await card(id)).toMatchObject({ delivery: 'delivered', attempts: [{ attempt: 2 }] });
    expect(tasks.size).toBe(1);
  });

  it('отказ 4xx не повторяется сам, диспетчер возвращает в работу', async () => {
    const id = await confirmed();
    const retry = (cookie: string) => post(cookie, `/requests/${id}/delivery/retry`);
    await retry(dispatcher).expect(409);
    mode = 422;
    await delivery.processNext();
    expect(await card(id)).toMatchObject({ delivery: 'failed' });
    await skipPause();
    expect(await delivery.processNext()).toBe(false);

    mode = 'ok';
    await retry(mhc).expect(403);
    await retry(dispatcher).expect(200);
    await delivery.processNext();
    expect(await card(id)).toMatchObject({ delivery: 'delivered' });
    expect(new Set(calls.map((call) => call.key))).toEqual(new Set([id]));
  });
});

describe('исправление маршрута', () => {
  it('меняет службу у той же задачи', async () => {
    const id = await confirmed();
    await delivery.processNext();
    const response = await reroute(id).expect(200);
    expect(response.body).toMatchObject({
      route: 'facilities',
      decidedBy: 'dispatcher',
      revision: 2,
      delivery: 'delivered',
      reroute: 'pending',
      triage: { route: 'it' },
    });
    await delivery.processNext();
    expect(calls.at(-1)).toEqual({ method: 'PUT', key: id });
    expect([...tasks.values()]).toEqual([{ service: 'facilities' }]);
    expect(await card(id)).toMatchObject({ reroute: 'delivered' });
  });

  it('до доставки: сначала уходит доставка, потом исправление', async () => {
    const id = await confirmed();
    mode = 503;
    await delivery.processNext();
    await reroute(id).expect(200);
    expect(await delivery.processNext()).toBe(false);
    mode = 'ok';
    await skipPause();
    await delivery.processNext();
    await delivery.processNext();
    expect(calls.map((call) => call.method)).toEqual(['POST', 'POST', 'PUT']);
    expect([...tasks.values()]).toEqual([{ service: 'facilities' }]);
  });

  it('отклонённое исправление видно и после второго, повтор отправляет оба по порядку', async () => {
    const id = await confirmed();
    await delivery.processNext();
    await reroute(id).expect(200);
    mode = 422;
    await delivery.processNext();
    await reroute(id, { route: 'it', revision: 2 }).expect(200);
    expect(await delivery.processNext()).toBe(false);
    expect(await card(id)).toMatchObject({ delivery: 'delivered', reroute: 'failed' });

    mode = 'ok';
    const retried = await post(dispatcher, `/requests/${id}/delivery/retry`).expect(200);
    expect(retried.body).toMatchObject({ reroute: 'pending' });
    await delivery.processNext();
    await delivery.processNext();
    expect(await card(id)).toMatchObject({ route: 'it', reroute: 'delivered' });
    expect([...tasks.values()]).toEqual([{ service: 'it' }]);
  });

  it('устаревшая revision, та же служба, уточнение и чужая роль отклоняются', async () => {
    const id = await confirmed();
    await reroute(id, { revision: 2 }).expect(409);
    await reroute(id, { route: 'it' }).expect(409);
    await reroute(id, { route: 'clarification' }).expect(400);
    await post(mhc, `/requests/${id}/reroute`, {}).expect(403);
  });
});

describe('недоставленные', () => {
  it('SQL-файл и API считают одинаково, администратор видит свою клинику', async () => {
    const id = await confirmed();
    await register('E02');
    mode = 503;
    await delivery.processNext();

    const sql = readFileSync(
      join(import.meta.dirname, '../../../../sql/undelivered_by_clinic.sql'),
      'utf8',
    );
    const fromFile = async () => {
      const rows = await db.query<Record<string, string>[]>(sql);
      return rows.map((row) => ({
        clinic: row.clinic,
        registeredNotDelivered: Number(row.registered_not_delivered),
        waitingForQueue: Number(row.waiting_for_queue),
        waitingForPeopleOrTriage: Number(row.waiting_for_people_or_triage),
      }));
    };
    const all = await get(dispatcher, '/stats/undelivered');
    expect(all.body).toHaveLength(5);
    expect(all.body).toEqual(await fromFile());
    const own = [
      {
        clinic: 'МХЦ',
        registeredNotDelivered: 2,
        waitingForQueue: 1,
        waitingForPeopleOrTriage: 1,
      },
    ];
    expect((await get(mhc, '/stats/undelivered')).body).toEqual(own);

    mode = 'ok';
    await skipPause();
    await delivery.processNext();
    expect(await card(id)).toMatchObject({ delivery: 'delivered' });
    expect((await get(mhc, '/stats/undelivered')).body).toMatchObject([
      { registeredNotDelivered: 1, waitingForQueue: 0 },
    ]);
  });
});

describe('правила повтора', () => {
  it('пауза удваивается от 2 до 60 с, разброс уменьшает её не больше чем вдвое', () => {
    const pauses = [1, 2, 3, 5, 6, 1000].map((attempt) => backoffSeconds(attempt, () => 1));
    expect(pauses).toEqual([2, 4, 8, 32, 60, 60]);
    expect(backoffSeconds(1, () => 0)).toBe(1);
  });

  it.each([
    [200, 'accepted'],
    [408, 'retry'],
    [429, 'retry'],
    [500, 'retry'],
    [400, 'rejected'],
    [404, 'rejected'],
  ])('%i: %s', (status, result) => {
    expect(classifyStatus(status).result).toBe(result);
  });
});
