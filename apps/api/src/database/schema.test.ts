import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appUrl, TEST_PASSWORD } from '../testing/database.js';
import { migrateAndSeed } from './migrate.js';

const db = new Client({ connectionString: appUrl() });
beforeAll(() => db.connect());
afterAll(() => db.end());

async function snapshot() {
  const clinics = await db.query('SELECT * FROM app.clinics ORDER BY id');
  const users = await db.query<{ role: string; clinic_id: number | null }>(
    'SELECT * FROM app.users ORDER BY id',
  );
  return { clinics: clinics.rows, users: users.rows };
}

async function insertRequest(eventId: string, clinic = 'mhc'): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO app.requests (event_id, clinic_id, created_by, text)
     SELECT $1, c.id, u.id, 'Не печатает принтер'
     FROM app.clinics c JOIN app.users u ON u.clinic_id = c.id WHERE c.code = $2
     RETURNING id`,
    [eventId, clinic],
  );
  return rows[0]!.id;
}

describe('seed', () => {
  it('создаёт пять клиник с администратором в каждой и диспетчера', async () => {
    const { clinics, users } = await snapshot();
    expect(clinics).toHaveLength(5);
    const admins = users.filter((u) => u.role === 'clinic_admin');
    expect(new Set(admins.map((u) => u.clinic_id)).size).toBe(5);
    expect(users.filter((u) => u.role === 'dispatcher')).toHaveLength(1);
    expect(users).toHaveLength(6);
  });

  it('при повторном запуске ничего не меняет', async () => {
    const before = await snapshot();
    await migrateAndSeed(appUrl(), TEST_PASSWORD);
    expect(await snapshot()).toEqual(before);
  });
});

describe('ограничения БД', () => {
  it('не дают создать администратора без клиники и диспетчера с клиникой', async () => {
    const insert = (role: string, clinicId: string) =>
      db.query(
        `INSERT INTO app.users (login, password_hash, role, clinic_id)
         VALUES ('invalid', '-', '${role}', ${clinicId})`,
      );
    const constraint = { constraint: 'users_clinic_matches_role' };
    await expect(insert('clinic_admin', 'NULL')).rejects.toMatchObject(constraint);
    await expect(insert('dispatcher', '(SELECT min(id) FROM app.clinics)')).rejects.toMatchObject(
      constraint,
    );
  });

  it('событие уникально внутри клиники, но не между клиниками', async () => {
    await insertRequest('S01', 'mhc');
    await expect(insertRequest('S01', 'mhc')).rejects.toMatchObject({
      constraint: 'requests_clinic_event_unique',
    });
    await expect(insertRequest('S01', 'children')).resolves.toBeTruthy();
  });

  it('у заявки не больше одного задания на доставку при любой revision', async () => {
    const requestId = await insertRequest('S02');
    const deliver = (revision: number) =>
      db.query(`INSERT INTO app.outbox (request_id, kind, revision) VALUES ($1, 'deliver', $2)`, [
        requestId,
        revision,
      ]);
    await deliver(1);
    await expect(deliver(2)).rejects.toMatchObject({ constraint: 'outbox_single_delivery' });
  });
});
