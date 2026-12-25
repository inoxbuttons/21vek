import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import request from 'supertest';
import { configureHttp } from '../bootstrap.js';
import { appUrl, TEST_PASSWORD } from './database.js';

/** Настоящее приложение на тестовой базе. `extra` добавляет то, чего нет в API: пробные маршруты, worker. */
export async function startTestApp(
  extra: { imports?: Type[]; controllers?: Type[] } = {},
): Promise<INestApplication<Server>> {
  // Конфигурация читается при импорте модуля, поэтому окружение задаётся до него.
  process.env.DATABASE_URL = appUrl();
  process.env.JWT_SECRET = 'test-secret-'.repeat(4);
  process.env.LOG_LEVEL = 'fatal';
  // Личный .env не должен менять результат тестов.
  process.env.DEMO_MODE = 'false';
  const { AppModule } = await import('../app.module.js');
  const module = await Test.createTestingModule({
    imports: [AppModule, ...(extra.imports ?? [])],
    controllers: extra.controllers ?? [],
  }).compile();
  const app = module.createNestApplication<INestApplication<Server>>({ logger: false });
  configureHttp(app);
  // Без открытого порта supertest запускал бы и закрывал сервер на каждый запрос, мешая параллельным.
  await app.listen(0, '127.0.0.1');
  return app;
}

export const login = (app: INestApplication<Server>, name: string, password = TEST_PASSWORD) =>
  request(app.getHttpServer()).post('/api/v1/auth/login').send({ login: name, password });

export async function sessionOf(app: INestApplication<Server>, name: string): Promise<string> {
  const response = await login(app, name).expect(200);
  return response.headers['set-cookie']![0]!.split(';')[0]!;
}
