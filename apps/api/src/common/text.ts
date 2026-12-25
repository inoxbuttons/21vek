import { z } from 'zod';

/** PostgreSQL не хранит нулевой символ в text: без проверки такой ввод дал бы 500. */
export const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes('\0'), 'Недопустимый символ');
