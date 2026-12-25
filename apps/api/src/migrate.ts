import { z } from 'zod';
import { parseEnv } from './config/env.js';
import { migrateAndSeed } from './database/migrate.js';

const { DATABASE_URL } = parseEnv(process.env);
const seedPassword = z
  .string({ error: 'Не задан SEED_PASSWORD' })
  .min(8, 'SEED_PASSWORD короче 8 символов')
  .parse(process.env.SEED_PASSWORD);

await migrateAndSeed(DATABASE_URL, seedPassword);
