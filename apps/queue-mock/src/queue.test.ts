import type { INestApplication } from '@nestjs/common';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Task } from './tasks.service.js';

const DATABASE = 'queue_test';
const url = (database: string) =>
  `postgres://postgres:${encodeURIComponent(process.env.POSTGRES_PASSWORD ?? '')}@${process.env.TEST_DB_HOST ?? '127.0.0.1:5440'}/${database}`;

async function asAdmin(database: string, ...statements: string[]): Promise<void> {
  const client = new Client({ connectionString: url(database) });
  await client.connect();
  for (const statement of statements) await client.query(statement);
  await client.end();
}

let app: INestApplication;
let base: string;

async function start(): Promise<void> {
  const { AppModule } = await import('./app.module.js');
  app = await NestFactory.create(AppModule, { logger: false });
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
}

beforeAll(async () => {
  await asAdmin(
    'postgres',
    `DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`,
    `CREATE DATABASE ${DATABASE}`,
  );
  await asAdmin(DATABASE, 'CREATE SCHEMA queue_mock');
  process.env.DATABASE_URL = url(DATABASE);
  await start();
});
afterAll(() => app.close());
beforeEach(async () => {
  await asAdmin(DATABASE, 'TRUNCATE queue_mock.tasks');
  await setMode('ok');
});

const send = (method: string, path: string, body: object, key?: string) =>
  fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key }) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(300),
  });
const setMode = (mode: string) => send('PUT', '/mode', { mode });
const tasks = async () => (await (await fetch(`${base}/tasks`)).json()) as Task[];
const task = { requestNumber: 1, clinic: 'МХЦ', service: 'it', text: 'Не печатает принтер' };

describe('имитатор очереди', () => {
  it('повтор ключа возвращает прежнюю задачу', async () => {
    expect((await send('POST', '/tasks', task, 'k1')).status).toBe(201);
    const repeat = await send('POST', '/tasks', { ...task, service: 'facilities' }, 'k1');
    expect(repeat.status).toBe(200);
    expect(await repeat.json()).toMatchObject({ key: 'k1', service: 'it' });
    expect(await tasks()).toHaveLength(1);
  });

  it('unavailable и timeout ничего не сохраняют', async () => {
    await setMode('unavailable');
    expect((await send('POST', '/tasks', task, 'k1')).status).toBe(503);
    await setMode('timeout');
    await expect(send('POST', '/tasks', task, 'k1')).rejects.toThrow();
    expect(await tasks()).toEqual([]);
  });

  it('accept_then_drop сохраняет задачу, но рвёт соединение', async () => {
    await setMode('accept_then_drop');
    await expect(send('POST', '/tasks', task, 'k1')).rejects.toThrow();
    await setMode('ok');
    expect((await send('POST', '/tasks', task, 'k1')).status).toBe(200);
    expect(await tasks()).toHaveLength(1);
  });

  it('PUT меняет службу, неизвестный ключ: 404', async () => {
    await send('POST', '/tasks', task, 'k1');
    expect((await send('PUT', '/tasks/k1', { service: 'facilities' })).status).toBe(200);
    expect(await tasks()).toMatchObject([{ key: 'k1', service: 'facilities' }]);
    expect((await send('PUT', '/tasks/k2', { service: 'it' })).status).toBe(404);
  });

  it('без ключа, с неверным телом и режимом: 400', async () => {
    expect((await send('POST', '/tasks', task)).status).toBe(400);
    expect((await send('POST', '/tasks', { ...task, service: 'hr' }, 'k1')).status).toBe(400);
    expect((await setMode('broken')).status).toBe(400);
  });

  it('задачи переживают перезапуск', async () => {
    await send('POST', '/tasks', task, 'k1');
    await app.close();
    await start();
    expect((await send('POST', '/tasks', task, 'k1')).status).toBe(200);
  });
});
