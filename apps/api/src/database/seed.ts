import { hash } from '@node-rs/argon2';
import type { DataSource } from 'typeorm';

const CLINICS = [
  { code: 'mhc', name: 'МХЦ' },
  { code: 'children', name: 'Детская' },
  { code: 'north', name: 'Северная' },
  { code: 'river', name: 'Речная' },
  { code: 'garden', name: 'Садовая' },
];

/** Повторный запуск ничего не меняет: существующие клиники и пользователи пропускаются. */
export async function seed(dataSource: DataSource, password: string): Promise<void> {
  await dataSource.transaction(async (manager) => {
    for (const { code, name } of CLINICS) {
      await manager.query(
        'INSERT INTO app.clinics (code, name) VALUES ($1, $2) ON CONFLICT (code) DO NOTHING',
        [code, name],
      );
      await manager.query(
        `INSERT INTO app.users (login, password_hash, role, clinic_id)
         SELECT $1, $2, 'clinic_admin', id FROM app.clinics WHERE code = $3
         ON CONFLICT (login) DO NOTHING`,
        [`admin-${code}`, await hash(password), code],
      );
    }
    await manager.query(
      `INSERT INTO app.users (login, password_hash, role) VALUES ('dispatcher', $1, 'dispatcher')
       ON CONFLICT (login) DO NOTHING`,
      [await hash(password)],
    );
  });
}
