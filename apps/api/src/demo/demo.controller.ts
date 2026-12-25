import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Put,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { Roles } from '../auth/access.js';
import type { Env } from '../config/env.js';

const modeSchema = z.object({
  mode: z.enum(['ok', 'unavailable', 'timeout', 'accept_then_drop']),
});
type QueueMode = z.infer<typeof modeSchema>;

/** Только для показа: переключает отказ имитатора очереди. Без DEMO_MODE маршрутов как будто нет. */
@Controller('demo/queue-mode')
@Roles('dispatcher')
export class DemoController {
  constructor(private readonly config: ConfigService<Env, true>) {}

  @Get()
  get(): Promise<QueueMode> {
    return this.call({});
  }

  @Put()
  set(@Body({ schema: modeSchema }) body: QueueMode): Promise<QueueMode> {
    return this.call({
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  private async call(init: RequestInit): Promise<QueueMode> {
    if (!this.config.get('DEMO_MODE', { infer: true })) throw new NotFoundException();
    try {
      const url = new URL('/mode', this.config.get('QUEUE_URL', { infer: true }));
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(3000) });
      return modeSchema.parse(await response.json());
    } catch {
      throw new ServiceUnavailableException('Имитатор очереди не отвечает');
    }
  }
}
