import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
  Put,
  Res,
} from '@nestjs/common';
import { z } from 'zod';
import { TasksService, type NewTask, type Service } from './tasks.service.js';

const modeSchema = z.object({
  mode: z.enum(['ok', 'unavailable', 'timeout', 'accept_then_drop']),
});
type Mode = z.infer<typeof modeSchema>['mode'];

const service = z.enum(['it', 'facilities']);
const taskSchema = z.object({
  requestNumber: z.number().int(),
  clinic: z.string().min(1),
  service,
  text: z.string().min(1),
});

/** Нужная часть ответа Express: отдельный пакет типов ради неё не ставим. */
interface HttpResponse {
  status(code: number): { json(body: unknown): void };
  destroy(): void;
}

@Controller()
export class QueueController {
  /** Только в памяти: после перезапуска имитатор снова исправен. */
  private mode: Mode = 'ok';

  constructor(private readonly tasks: TasksService) {}

  @Get('mode')
  getMode() {
    return { mode: this.mode };
  }

  @Put('mode')
  setMode(@Body({ schema: modeSchema }) body: { mode: Mode }) {
    this.mode = body.mode;
    return body;
  }

  @Get('tasks')
  list() {
    return this.tasks.list();
  }

  @Post('tasks')
  async create(
    @Headers('idempotency-key') key: string | undefined,
    @Body({ schema: taskSchema }) body: NewTask,
    @Res() response: HttpResponse,
  ): Promise<void> {
    if (!key) throw new BadRequestException('Нужен заголовок Idempotency-Key');
    await this.respond(response, async () => {
      const { created, task } = await this.tasks.create(key, body);
      return { status: created ? 201 : 200, body: task };
    });
  }

  @Put('tasks/:key')
  async changeService(
    @Param('key') key: string,
    @Body({ schema: z.object({ service }) }) body: { service: Service },
    @Res() response: HttpResponse,
  ): Promise<void> {
    await this.respond(response, async () => {
      const task = await this.tasks.changeService(key, body.service);
      if (!task) throw new NotFoundException('Задачи с таким ключом нет');
      return { status: 200, body: task };
    });
  }

  /** Режим отказа действует только на приём и изменение задач, просмотр работает всегда. */
  private async respond(
    response: HttpResponse,
    save: () => Promise<{ status: number; body: unknown }>,
  ): Promise<void> {
    const { mode } = this;
    if (mode === 'unavailable') {
      response.status(503).json({ message: 'Очередь недоступна' });
      return;
    }
    // Ответа не будет: соединение закроет клиент по своему таймауту.
    if (mode === 'timeout') return;
    const result = await save();
    if (mode === 'accept_then_drop') response.destroy();
    else response.status(result.status).json(result.body);
  }
}
