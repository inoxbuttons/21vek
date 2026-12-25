import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { Pool } from 'pg';

export type Service = 'it' | 'facilities';

export interface NewTask {
  requestNumber: number;
  clinic: string;
  service: Service;
  text: string;
}

export interface Task extends NewTask {
  key: string;
  createdAt: Date;
  updatedAt: Date;
}

const COLUMNS = `key, request_number AS "requestNumber", clinic, service, text,
  created_at AS "createdAt", updated_at AS "updatedAt"`;

@Injectable()
export class TasksService implements OnModuleInit {
  constructor(@Inject(Pool) private readonly pool: Pool) {}

  /** Задачи лежат в БД, чтобы защита от дублей переживала перезапуск имитатора. */
  async onModuleInit(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS queue_mock.tasks (
        key            text PRIMARY KEY,
        request_number int NOT NULL,
        clinic         text NOT NULL,
        service        text NOT NULL CHECK (service IN ('it', 'facilities')),
        text           text NOT NULL,
        created_at     timestamptz NOT NULL DEFAULT now(),
        updated_at     timestamptz NOT NULL DEFAULT now()
      )`);
  }

  /** Повтор ключа возвращает прежнюю задачу. Дубль отсекает первичный ключ. */
  async create(key: string, task: NewTask): Promise<{ created: boolean; task: Task }> {
    const inserted = await this.pool.query<Task>(
      `INSERT INTO queue_mock.tasks (key, request_number, clinic, service, text)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (key) DO NOTHING RETURNING ${COLUMNS}`,
      [key, task.requestNumber, task.clinic, task.service, task.text],
    );
    if (inserted.rows[0]) return { created: true, task: inserted.rows[0] };
    const existing = await this.pool.query<Task>(
      `SELECT ${COLUMNS} FROM queue_mock.tasks WHERE key = $1`,
      [key],
    );
    return { created: false, task: existing.rows[0]! };
  }

  async changeService(key: string, service: Service): Promise<Task | null> {
    const { rows } = await this.pool.query<Task>(
      `UPDATE queue_mock.tasks SET service = $2, updated_at = now() WHERE key = $1
       RETURNING ${COLUMNS}`,
      [key, service],
    );
    return rows[0] ?? null;
  }

  async list(): Promise<Task[]> {
    const { rows } = await this.pool.query<Task>(
      `SELECT ${COLUMNS} FROM queue_mock.tasks ORDER BY created_at DESC, key LIMIT 100`,
    );
    return rows;
  }
}
