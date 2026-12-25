import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import type { Service } from '../triage/triage.types.js';

export interface QueueTask {
  requestNumber: number;
  clinic: string;
  service: Service;
  text: string;
}

export interface QueueReply {
  result: 'accepted' | 'retry' | 'rejected';
  httpStatus: number | null;
  /** Код без подробностей: тело ответа очереди могло бы содержать текст заявки. */
  error: string | null;
}

/** Ключ у заявки один на все попытки: по нему очередь отсекает дубли. */
export interface QueueClient {
  submit(key: string, task: QueueTask): Promise<QueueReply>;
  changeService(key: string, service: Service): Promise<QueueReply>;
}

/** Временный отказ повторяем, остальные 4xx повтор не исправит. */
export function classifyStatus(httpStatus: number): QueueReply {
  if (httpStatus >= 200 && httpStatus < 300) return { result: 'accepted', httpStatus, error: null };
  const temporary = httpStatus === 408 || httpStatus === 429 || httpStatus >= 500;
  return { result: temporary ? 'retry' : 'rejected', httpStatus, error: `http_${httpStatus}` };
}

@Injectable()
export class HttpQueueClient implements QueueClient {
  private readonly url: string;
  private readonly timeoutMs: number;

  constructor(config: ConfigService<Env, true>) {
    this.url = config.get('QUEUE_URL', { infer: true });
    this.timeoutMs = config.get('QUEUE_TIMEOUT_MS', { infer: true });
  }

  submit(key: string, task: QueueTask): Promise<QueueReply> {
    return this.send('POST', '/tasks', task, { 'Idempotency-Key': key });
  }

  changeService(key: string, service: Service): Promise<QueueReply> {
    return this.send('PUT', `/tasks/${encodeURIComponent(key)}`, { service });
  }

  private async send(
    method: string,
    path: string,
    body: object,
    headers: Record<string, string> = {},
  ): Promise<QueueReply> {
    try {
      const response = await fetch(new URL(path, this.url), {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      await response.body?.cancel();
      return classifyStatus(response.status);
    } catch (error) {
      // Неизвестно, успела ли очередь сохранить задачу. Повтор с тем же ключом безопасен.
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      return { result: 'retry', httpStatus: null, error: timedOut ? 'timeout' : 'network' };
    }
  }
}
