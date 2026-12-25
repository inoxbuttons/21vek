import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  JWT_SECRET: z.string().min(32),
  TRIAGE_PROVIDER: z.enum(['ollama', 'simulator']).default('ollama'),
  OLLAMA_URL: z.url({ protocol: /^https?$/ }).default('http://127.0.0.1:11434'),
  OLLAMA_MODEL: z.string().min(1).default('qwen3:8b'),
  // Верхняя граница меньше lease в outbox (90 с), иначе разбор начал бы второй worker.
  OLLAMA_TIMEOUT_MS: z.coerce.number().int().min(100).max(80_000).default(60_000),
  QUEUE_URL: z.url({ protocol: /^https?$/ }).default('http://127.0.0.1:3200'),
  // Меньше lease доставки (20 с), иначе ту же заявку одновременно отправил бы второй worker.
  QUEUE_TIMEOUT_MS: z.coerce.number().int().min(100).max(15_000).default(5_000),
  DEMO_MODE: z.stringbool().default(false),
  AUTO_DISPATCH_ENABLED: z.stringbool().default(true),
  // Выше 0.5: этим значением ограничен score имитатора и спорных ответов, они всегда идут диспетчеру.
  AUTO_DISPATCH_MIN_SCORE: z.coerce.number().gt(0.5).max(1).default(0.8),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

export type Env = z.infer<typeof envSchema>;

/** Останавливает запуск при неверной конфигурации. Значения в ошибку не попадают: там могут быть пароли. */
export function parseEnv(source: Record<string, unknown>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;
  const problems = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  throw new Error(`Неверная конфигурация:\n${problems.join('\n')}`);
}
