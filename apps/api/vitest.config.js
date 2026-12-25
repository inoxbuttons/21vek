import { existsSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { defineConfig } from 'vitest/config';

// Пароли локальной БД берём из того же .env, что и Docker Compose. В CI их задаёт окружение.
const envFile = join(import.meta.dirname, '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    globalSetup: './src/testing/global-setup.ts',
    // У файлов общая тестовая база, параллельный запуск дал бы случайные падения.
    fileParallelism: false,
  },
});
