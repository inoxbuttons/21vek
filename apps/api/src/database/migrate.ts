import { DataSource } from 'typeorm';
import { Initial1766620800000 } from './migrations/1766620800000-initial.js';
import { HandoffReason1766707200000 } from './migrations/1766707200000-handoff-reason.js';
import { seed } from './seed.js';

/** Приводит БД к текущей схеме и добавляет учебные записи. Повторный запуск безопасен. */
export async function migrateAndSeed(databaseUrl: string, seedPassword: string): Promise<void> {
  const dataSource = new DataSource({
    type: 'postgres',
    url: databaseUrl,
    schema: 'app',
    synchronize: false,
    migrations: [Initial1766620800000, HandoffReason1766707200000],
  });
  await dataSource.initialize();
  try {
    const applied = await dataSource.runMigrations();
    await seed(dataSource, seedPassword);
    console.log(`Миграций применено: ${applied.length}, учебные записи на месте`);
  } finally {
    await dataSource.destroy();
  }
}
