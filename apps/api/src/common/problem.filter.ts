import { STATUS_CODES } from 'node:http';
import { Catch, HttpException, Logger, type ArgumentsHost } from '@nestjs/common';
import type { ExceptionFilter } from '@nestjs/common';
import type { Request, Response } from 'express';

const CODES: Record<number, string> = {
  400: 'validation_failed',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'payload_too_large',
  429: 'too_many_requests',
  503: 'service_unavailable',
};

function statusOf(error: unknown): number {
  if (error instanceof HttpException) return error.getStatus();
  // Ошибки разбора тела приходят от Express, а не от NestJS.
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : 500;
}

function detailOf(error: unknown): string | undefined {
  if (!(error instanceof HttpException)) return undefined;
  const { message } = error.getResponse() as { message?: string | string[] };
  return Array.isArray(message) ? message.join('; ') : (message ?? error.message);
}

/** Все ошибки API в одном виде: application/problem+json с `code` и `requestId`. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemFilter.name);

  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const status = statusOf(error);
    if (status === 500) {
      // Только сообщение и стек: сам объект ошибки БД содержит параметры запроса, а в них текст заявки.
      const { message, stack } = error instanceof Error ? error : new Error('Неизвестная ошибка');
      this.logger.error(message, stack);
    }
    response
      .status(status)
      .type('application/problem+json')
      .send(
        JSON.stringify({
          title: STATUS_CODES[status],
          status,
          code: CODES[status] ?? 'internal_error',
          detail: detailOf(error),
          requestId: http.getRequest<Request & { id?: string }>().id,
        }),
      );
  }
}
