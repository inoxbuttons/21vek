import { setTimeout as sleep } from 'node:timers/promises';
import {
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { DeliveryJob } from './delivery/delivery.job.js';
import { TriageJob } from './triage/triage.job.js';

const IDLE_MS = 1000;

/** Опрашивает outbox. Тесты этот класс не подключают и вызывают `processNext` сами. */
@Injectable()
export class WorkerLoop implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(WorkerLoop.name);
  private stopped = false;

  constructor(
    private readonly triage: TriageJob,
    private readonly delivery: DeliveryJob,
  ) {}

  onApplicationBootstrap(): void {
    // Два независимых цикла: медленная модель не задерживает доставку, а отказ очереди разбор.
    void this.run(this.triage);
    void this.run(this.delivery);
  }

  /** Незаконченную работу не ждём: задание освободится, когда истечёт lease. */
  beforeApplicationShutdown(): void {
    this.stopped = true;
  }

  private async run(job: { processNext(): Promise<boolean> }): Promise<void> {
    while (!this.stopped) {
      let worked = false;
      try {
        worked = await job.processNext();
      } catch (error) {
        // Обычно это недоступная БД. Цикл должен пережить её перезапуск.
        this.logger.error(error instanceof Error ? error.message : 'Неизвестная ошибка');
      }
      if (!worked) await sleep(IDLE_MS);
    }
  }
}
