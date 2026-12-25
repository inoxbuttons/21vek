import {
  Controller,
  Get,
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Pool } from 'pg';
import { QueueController } from './queue.controller.js';
import { TasksService } from './tasks.service.js';

@Controller('health')
class HealthController {
  constructor(@Inject(Pool) private readonly pool: Pool) {}

  @Get('ready')
  async ready() {
    await this.pool.query('SELECT 1');
    return { status: 'ok' };
  }
}

@Module({
  controllers: [HealthController, QueueController],
  providers: [
    TasksService,
    {
      provide: Pool,
      useFactory: () => {
        const connectionString = process.env.DATABASE_URL;
        if (!connectionString) throw new Error('Не задан DATABASE_URL');
        const pool = new Pool({ connectionString, max: 5, connectionTimeoutMillis: 2000 });
        // Без обработчика обрыв простаивающего соединения завершает весь процесс.
        pool.on('error', (error) => new Logger('Pool').warn(error.message));
        return pool;
      },
    },
  ],
})
export class AppModule implements OnApplicationShutdown {
  constructor(@Inject(Pool) private readonly pool: Pool) {}

  async onApplicationShutdown() {
    await this.pool.end();
  }
}
