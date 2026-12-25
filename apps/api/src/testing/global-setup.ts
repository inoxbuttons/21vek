import { Client } from 'pg';
import { migrateAndSeed } from '../database/migrate.js';
import { adminUrl, appUrl, TEST_DATABASE, TEST_PASSWORD } from './database.js';

async function asAdmin(database: string, statements: string[]): Promise<void> {
  const client = new Client({ connectionString: adminUrl(database) });
  await client.connect();
  try {
    for (const statement of statements) await client.query(statement);
  } finally {
    await client.end();
  }
}

/** Каждый прогон начинается с пустой базы, поэтому миграции проверяются с нуля. */
export default async function setup(): Promise<void> {
  await asAdmin('postgres', [
    `DROP DATABASE IF EXISTS ${TEST_DATABASE} WITH (FORCE)`,
    `CREATE DATABASE ${TEST_DATABASE}`,
  ]);
  await asAdmin(TEST_DATABASE, ['CREATE SCHEMA app AUTHORIZATION app']);
  await migrateAndSeed(appUrl(), TEST_PASSWORD);
}
