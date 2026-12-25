import { Controller, Get, type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Server } from 'node:http';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { login as loginTo, sessionOf as openSession, startTestApp } from '../testing/app.js';
import { Roles } from './access.js';
import { LOGIN_ATTEMPTS_PER_MINUTE } from './auth.module.js';

/** Маршруты только для проверки guard: маршруты диспетчера появятся на этапе 3. */
@Controller('probe')
class ProbeController {
  @Get('dispatcher')
  @Roles('dispatcher')
  dispatcherOnly() {
    return { ok: true };
  }

  @Get('any')
  any() {
    return { ok: true };
  }
}

let app: INestApplication<Server>;

beforeAll(async () => {
  app = await startTestApp({ controllers: [ProbeController] });
});
afterAll(() => app.close());

const login = (name: string, password?: string) => loginTo(app, name, password);
const sessionOf = (name: string) => openSession(app, name);

const get = (path: string, cookie = '') =>
  request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie);

describe('вход', () => {
  it('ставит защищённую cookie и не раскрывает хеш', async () => {
    const response = await login('admin-mhc').expect(200);
    const cookie = response.headers['set-cookie']![0]!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(response.body).toEqual({
      id: expect.any(Number) as number,
      login: 'admin-mhc',
      role: 'clinic_admin',
      clinic: { code: 'mhc', name: 'МХЦ' },
    });
  });

  it('одинаково отвечает на неверный пароль и неизвестный логин', async () => {
    const wrongPassword = await login('admin-mhc', 'wrong').expect(401);
    const unknownLogin = await login('nobody', 'wrong').expect(401);
    const detail = 'Неверный логин или пароль';
    expect(wrongPassword.body).toMatchObject({ code: 'unauthorized', detail });
    expect(unknownLogin.body).toMatchObject({ code: 'unauthorized', detail });
    expect(wrongPassword.headers['content-type']).toMatch('application/problem+json');
  });

  it('отклоняет тело без пароля и повреждённый JSON', async () => {
    const post = () => request(app.getHttpServer()).post('/api/v1/auth/login');
    const response = await post().send({ login: 'admin-mhc' }).expect(400);
    expect(response.body).toMatchObject({ code: 'validation_failed' });
    await post().type('json').send('{"login":').expect(400);
  });

  it('ограничивает попытки по логину и не мешает другим', async () => {
    for (let i = 0; i < LOGIN_ATTEMPTS_PER_MINUTE; i++) {
      await login('admin-garden', 'wrong').expect(401);
    }
    const blocked = await login('admin-garden').expect(429);
    expect(blocked.body).toMatchObject({ code: 'too_many_requests' });
    await login('admin-river').expect(200);
  });
});

describe('доступ', () => {
  it('закрыт без входа, при подделанной и просроченной сессии', async () => {
    await get('/auth/me').expect(401);
    await get('/probe/any').expect(401);
    const sign = (secret: string, expiresIn: number) =>
      new JwtService().sign({ sub: '1' }, { secret, expiresIn });
    await get('/auth/me', `session=${sign('another-secret', 60)}`).expect(401);
    await get('/auth/me', `session=${sign(process.env.JWT_SECRET!, -1)}`).expect(401);
  });

  it('health открыт', async () => {
    await get('/health/live').expect(200);
    await get('/health/ready').expect(200);
  });

  it('me возвращает роль и клинику учётной записи', async () => {
    const admin = await get('/auth/me', await sessionOf('admin-children')).expect(200);
    expect(admin.body).toMatchObject({ role: 'clinic_admin', clinic: { code: 'children' } });
    const dispatcher = await get('/auth/me', await sessionOf('dispatcher')).expect(200);
    expect(dispatcher.body).toMatchObject({ role: 'dispatcher', clinic: null });
  });

  it('маршрут диспетчера закрыт для администратора', async () => {
    const response = await get('/probe/dispatcher', await sessionOf('admin-mhc')).expect(403);
    expect(response.body).toMatchObject({ code: 'forbidden' });
    await get('/probe/dispatcher', await sessionOf('dispatcher')).expect(200);
    await get('/probe/any', await sessionOf('admin-mhc')).expect(200);
  });

  it('смена учётной записи действует на открытую сессию', async () => {
    const db = app.get(DataSource);
    await db.query(
      `INSERT INTO app.users (login, password_hash, role, clinic_id)
       SELECT 'temporary', password_hash, role, clinic_id FROM app.users WHERE login = 'admin-north'`,
    );
    const cookie = await sessionOf('temporary');
    await db.query(
      `UPDATE app.users SET clinic_id = (SELECT id FROM app.clinics WHERE code = 'river')
       WHERE login = 'temporary'`,
    );
    const response = await get('/auth/me', cookie).expect(200);
    expect(response.body).toMatchObject({ clinic: { code: 'river' } });
    await db.query(`DELETE FROM app.users WHERE login = 'temporary'`);
    await get('/auth/me', cookie).expect(401);
  });

  it('выход удаляет cookie', async () => {
    const response = await request(app.getHttpServer()).post('/api/v1/auth/logout').expect(204);
    expect(response.headers['set-cookie']![0]).toMatch(/^session=;/);
  });
});
