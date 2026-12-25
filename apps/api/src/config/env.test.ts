import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.js';

const valid = {
  DATABASE_URL: 'postgres://app:secret@localhost:5440/clinic',
  JWT_SECRET: 'x'.repeat(32),
};

describe('parseEnv', () => {
  it('подставляет значения по умолчанию', () => {
    expect(parseEnv(valid)).toMatchObject({ PORT: 3100, LOG_LEVEL: 'info' });
  });

  it('требует DATABASE_URL', () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
  });

  it('не раскрывает значения в тексте ошибки', () => {
    const run = () => parseEnv({ DATABASE_URL: 'mysql://app:secret@db/clinic' });
    expect(run).toThrow(/DATABASE_URL/);
    expect(run).not.toThrow(/secret/);
  });

  it('отклоняет короткий JWT_SECRET', () => {
    expect(() => parseEnv({ ...valid, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });

  it('не даёт опустить порог до score имитатора', () => {
    expect(() => parseEnv({ ...valid, AUTO_DISPATCH_MIN_SCORE: '0.5' })).toThrow(/MIN_SCORE/);
    expect(parseEnv({ ...valid, AUTO_DISPATCH_ENABLED: 'false' })).toMatchObject({
      AUTO_DISPATCH_ENABLED: false,
      AUTO_DISPATCH_MIN_SCORE: 0.8,
    });
  });

  it('отклоняет неверный порт', () => {
    expect(() => parseEnv({ ...valid, PORT: '99999' })).toThrow(/PORT/);
  });
});
