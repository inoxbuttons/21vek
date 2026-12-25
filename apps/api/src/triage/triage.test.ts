import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OutboxService } from '../outbox/outbox.service.js';
import type { ReceivedEvent, RequestView } from '../requests/requests.dto.js';
import { sessionOf, startTestApp } from '../testing/app.js';
import { SERVICE_REPLIES } from './replies.js';
import { TRIAGE_LEASE_SECONDS, TriageJob } from './triage.job.js';
import { TriageModule } from './triage.module.js';
import type { TriageAnswer } from './triage.types.js';

const E01 = { eventId: 'E01', clinic: 'mhc', text: 'Не печатает принтер регистратуры' };
const E03 = { eventId: 'E03', clinic: 'mhc', text: 'В кабинете опять проблема' };
const IT: TriageAnswer = {
  route: 'it',
  confidence: 0.95,
  replyDraft: 'Направлена в технический отдел.',
  reason: 'Оргтехника',
};
const QUESTION: TriageAnswer = {
  route: 'clarification',
  confidence: 0.9,
  replyDraft: 'Что именно сломалось?',
  reason: 'Предмет не назван',
};

/** Подставная Ollama: тест задаёт ответ, а код провайдера и HTTP остаются настоящими. */
let reply: () => { status?: number; content?: string } | 'hang';
let prompts: { format: unknown; think: boolean; messages: { role: string; content: string }[] }[];
const answers = (answer: object) => () => ({ content: JSON.stringify(answer) });

let ollama: Server;
let app: INestApplication<Server>;
let db: DataSource;
let job: TriageJob;
let mhc: string;
let children: string;
let dispatcher: string;

beforeAll(async () => {
  ollama = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      prompts.push(JSON.parse(body) as (typeof prompts)[number]);
      const result = reply();
      if (result === 'hang') return;
      res.statusCode = result.status ?? 200;
      res.end(JSON.stringify({ message: { role: 'assistant', content: result.content ?? '' } }));
    });
  });
  await new Promise<void>((resolve) => ollama.listen(0, '127.0.0.1', resolve));
  process.env.TRIAGE_PROVIDER = 'ollama';
  process.env.OLLAMA_URL = `http://127.0.0.1:${(ollama.address() as AddressInfo).port}`;
  process.env.OLLAMA_MODEL = 'qwen3:8b';
  process.env.OLLAMA_TIMEOUT_MS = '300';
  process.env.AUTO_DISPATCH_ENABLED = 'true';
  process.env.AUTO_DISPATCH_MIN_SCORE = '0.8';

  app = await startTestApp({ imports: [TriageModule] });
  db = app.get(DataSource);
  job = app.get(TriageJob);
  mhc = await sessionOf(app, 'admin-mhc');
  children = await sessionOf(app, 'admin-children');
  dispatcher = await sessionOf(app, 'dispatcher');
});
afterAll(async () => {
  await app.close();
  ollama.closeAllConnections();
  ollama.close();
});
beforeEach(async () => {
  await db.query('TRUNCATE app.requests CASCADE');
  prompts = [];
  reply = answers(IT);
});

const post = (cookie: string, path: string, body: object) =>
  request(app.getHttpServer()).post(`/api/v1/requests${path}`).set('Cookie', cookie).send(body);

async function register(body: object): Promise<string> {
  const response = await post(mhc, '', body).expect(201);
  return (response.body as ReceivedEvent).request.id;
}

async function card(id: string): Promise<RequestView> {
  const response = await request(app.getHttpServer())
    .get(`/api/v1/requests/${id}`)
    .set('Cookie', mhc)
    .expect(200);
  return response.body as RequestView;
}

const jobs = (id: string) =>
  db.query<{ kind: string; revision: number; status: string }[]>(
    'SELECT kind, revision, status FROM app.outbox WHERE request_id = $1 ORDER BY id',
    [id],
  );

const actions = async (id: string) => {
  const rows = await db.query<{ action: string }[]>(
    'SELECT action FROM app.audit_log WHERE request_id = $1 ORDER BY id',
    [id],
  );
  return rows.map((row) => row.action);
};

describe('автоматическое решение', () => {
  it('высокий score: заявка подтверждена, доставка ждёт в outbox', async () => {
    const id = await register(E01);
    expect(await job.processNext()).toBe(true);
    expect(await card(id)).toMatchObject({
      status: 'confirmed',
      route: 'it',
      decidedBy: 'auto',
      // Текст модели о службе не используется: он обещал бы доставку, которой ещё не было.
      replyText: SERVICE_REPLIES.it,
      delivery: 'pending',
      triage: { source: 'ollama', model: 'qwen3:8b', score: 0.95, handoffReason: null },
    });
    expect(await jobs(id)).toEqual([
      { kind: 'triage', revision: 1, status: 'done' },
      { kind: 'deliver', revision: 1, status: 'pending' },
    ]);
    expect(await actions(id)).toEqual(['registered', 'triaged', 'route_decided']);
    expect(await job.processNext()).toBe(false);
  });

  it('модель получает текст отдельно от инструкции и схему ответа', async () => {
    await register(E01);
    await job.processNext();
    const [prompt] = prompts;
    expect(prompt).toMatchObject({ think: false, format: { type: 'object' } });
    expect(prompt!.messages.map((message) => message.role)).toEqual(['system', 'user']);
    expect(prompt!.messages[0]!.content).not.toContain(E01.text);
    expect(JSON.parse(prompt!.messages[1]!.content)).toEqual({
      text: E01.text,
      clarifications: [],
    });
  });

  it('уточнение: вопрос, ответ, повторный разбор с ответом', async () => {
    reply = answers(QUESTION);
    const id = await register(E03);
    await job.processNext();
    expect(await card(id)).toMatchObject({
      status: 'needs_clarification',
      route: 'clarification',
      decidedBy: 'auto',
      delivery: 'not_queued',
      clarifications: [{ revision: 1, question: QUESTION.replyDraft, answer: null }],
    });

    const answer = { answer: 'Не включается монитор', revision: 1 };
    await post(children, `/${id}/clarification`, answer).expect(404);
    await post(dispatcher, `/${id}/clarification`, answer).expect(403);
    const answered = await post(mhc, `/${id}/clarification`, answer).expect(200);
    expect(answered.body).toMatchObject({
      status: 'registered',
      revision: 2,
      route: null,
      decidedBy: null,
      triage: null,
    });
    await post(mhc, `/${id}/clarification`, answer).expect(409);

    reply = answers(IT);
    await job.processNext();
    expect(JSON.parse(prompts.at(-1)!.messages[1]!.content)).toEqual({
      text: E03.text,
      clarifications: [{ question: QUESTION.replyDraft, answer: answer.answer }],
    });
    expect(await card(id)).toMatchObject({ status: 'confirmed', route: 'it', revision: 2 });
  });

  it('третий вопрос подряд сам не уходит: решает диспетчер', async () => {
    reply = answers(QUESTION);
    const id = await register(E03);
    for (const revision of [1, 2]) {
      await job.processNext();
      await post(mhc, `/${id}/clarification`, { answer: 'Не знаю', revision }).expect(200);
    }
    await job.processNext();
    expect(await card(id)).toMatchObject({
      status: 'awaiting_decision',
      revision: 3,
      triage: { handoffReason: 'clarification_limit' },
    });
  });
});

describe('отказ модели', () => {
  it.each([
    ['недоступна', () => ({ status: 500 }), 'unavailable'],
    ['не отвечает', () => 'hang' as const, 'timeout'],
    ['вернула не JSON', () => ({ content: 'ИТ' }), 'invalid_response'],
    ['вышла за диапазон', answers({ ...IT, confidence: 95 }), 'invalid_response'],
    ['придумала маршрут', answers({ ...IT, route: 'already_accepted' }), 'invalid_response'],
  ])('%s: отвечает имитатор, решает диспетчер', async (_name, failure, fallbackReason) => {
    reply = failure;
    const id = await register(E01);
    await job.processNext();
    expect(await card(id)).toMatchObject({
      status: 'awaiting_decision',
      route: null,
      decidedBy: null,
      delivery: 'not_queued',
      triage: {
        route: 'it',
        source: 'simulator',
        score: 0.5,
        fallbackReason,
        handoffReason: 'simulator',
      },
    });
  });
});

describe('решение диспетчера', () => {
  const decision = { route: 'facilities', replyText: 'Передано в эксплуатацию.', revision: 1 };

  async function awaiting(): Promise<string> {
    reply = answers({ ...IT, confidence: 0.4 });
    const id = await register(E01);
    await job.processNext();
    expect(await card(id)).toMatchObject({
      status: 'awaiting_decision',
      triage: { handoffReason: 'low_confidence' },
    });
    return id;
  }

  it('применяется и видно, что маршрут выбрал человек', async () => {
    const id = await awaiting();
    const response = await post(dispatcher, `/${id}/decision`, decision).expect(200);
    expect(response.body).toMatchObject({
      status: 'confirmed',
      route: 'facilities',
      decidedBy: 'dispatcher',
      replyText: decision.replyText,
      delivery: 'pending',
      triage: { route: 'it' },
    });
  });

  it('может задать вопрос заявителю', async () => {
    const id = await awaiting();
    const question = { route: 'clarification', replyText: 'Какой кабинет?', revision: 1 };
    const response = await post(dispatcher, `/${id}/decision`, question).expect(200);
    expect(response.body).toMatchObject({
      status: 'needs_clarification',
      decidedBy: 'dispatcher',
      clarifications: [{ question: 'Какой кабинет?', answer: null }],
    });
  });

  it('устаревшая revision, чужая роль и неверное тело отклоняются', async () => {
    const id = await awaiting();
    await post(dispatcher, `/${id}/decision`, { ...decision, revision: 2 }).expect(409);
    await post(mhc, `/${id}/decision`, decision).expect(403);
    await post(dispatcher, `/${id}/decision`, { ...decision, replyText: ' ' }).expect(400);
    await post(dispatcher, `/${id}/decision`, { ...decision, route: 'already_accepted' }).expect(
      400,
    );
    expect(await card(id)).toMatchObject({ status: 'awaiting_decision' });
  });

  it('из одновременных решений проходит одно', async () => {
    const id = await awaiting();
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => post(dispatcher, `/${id}/decision`, decision)),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect((await jobs(id)).filter((item) => item.kind === 'deliver')).toHaveLength(1);
  });
});

describe('lease', () => {
  const expireLease = () => db.query(`UPDATE app.outbox SET lease_until = now() - interval '1 s'`);

  it('взятое задание не достаётся второму worker, после истечения достаётся', async () => {
    await register(E01);
    const outbox = app.get(OutboxService);
    const first = await outbox.claim(['triage'], TRIAGE_LEASE_SECONDS);
    expect(first).not.toBeNull();
    expect(await outbox.claim(['triage'], TRIAGE_LEASE_SECONDS)).toBeNull();

    await expireLease();
    const second = await outbox.claim(['triage'], TRIAGE_LEASE_SECONDS);
    expect(second).toMatchObject({ id: first!.id });
    // Опоздавший первый worker уже не может записать итог.
    expect(await outbox.complete(db.manager, first!)).toBe(false);
    expect(await outbox.complete(db.manager, second!)).toBe(true);
  });

  it('два worker параллельно разбирают разные заявки, каждую один раз', async () => {
    const ids = [await register(E01), await register(E03)];
    expect(await Promise.all([job.processNext(), job.processNext()])).toEqual([true, true]);
    expect(prompts).toHaveLength(2);
    for (const id of ids) expect(await card(id)).toMatchObject({ status: 'confirmed' });
  });

  it('более позднее задание заявки ждёт завершения раннего', async () => {
    const id = await register(E01);
    await db.query(
      `UPDATE app.outbox SET next_attempt_at = now() + interval '1 hour' WHERE request_id = $1`,
      [id],
    );
    await db.query(`INSERT INTO app.outbox (request_id, kind, revision) VALUES ($1, 'triage', 2)`, [
      id,
    ]);
    expect(await job.processNext()).toBe(false);
  });

  it('сбой записи итога ничего не сохраняет, задание повторится позже', async () => {
    const id = await register(E01);
    await db.query(
      `ALTER TABLE app.outbox ADD CONSTRAINT test_broken CHECK (kind <> 'deliver') NOT VALID`,
    );
    try {
      await job.processNext();
    } finally {
      await db.query('ALTER TABLE app.outbox DROP CONSTRAINT test_broken');
    }
    expect(await card(id)).toMatchObject({ status: 'registered', triage: null });
    await db.query('UPDATE app.outbox SET next_attempt_at = now()');
    await job.processNext();
    expect(await card(id)).toMatchObject({ status: 'confirmed' });
  });
});
