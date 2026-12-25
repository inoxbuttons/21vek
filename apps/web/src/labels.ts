import type { QueueMode, RequestView, Route, Status } from './api';

export const ROUTES: Record<Route, string> = {
  it: 'ИТ',
  facilities: 'Эксплуатация',
  clarification: 'Уточнение у заявителя',
};

export const STATUSES: Record<Status, string> = {
  registered: 'Определяем службу',
  awaiting_decision: 'Ждёт диспетчера',
  needs_clarification: 'Нужен ответ заявителя',
  confirmed: 'Маршрут выбран',
};

export const DELIVERY: Record<RequestView['delivery'], string> = {
  not_queued: 'Ещё не отправлялась',
  pending: 'Ожидает очередь',
  delivered: 'Доставлена',
  failed: 'Очередь отклонила',
};

export const HANDOFF: Record<string, string> = {
  auto_dispatch_disabled: 'автоматическая отправка выключена',
  clarification_limit: 'заявитель уже дважды отвечал, а вопрос остаётся',
  simulator: 'модель недоступна, ответил имитатор',
  keyword_conflict: 'слова заявки указывают на другую службу',
  low_confidence: 'модель не уверена в маршруте',
};

export const ATTEMPT_ERRORS: Record<string, string> = {
  timeout: 'очередь не ответила вовремя',
  network: 'соединение оборвалось',
};

export const QUEUE_MODES: Record<QueueMode, string> = {
  ok: 'Работает',
  unavailable: 'Недоступна (503)',
  timeout: 'Не отвечает',
  accept_then_drop: 'Приняла, но ответ потерян',
};
