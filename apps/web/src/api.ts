export type Route = 'it' | 'facilities' | 'clarification';
export type Service = Exclude<Route, 'clarification'>;
export type Status = 'registered' | 'awaiting_decision' | 'needs_clarification' | 'confirmed';
export type DeliveryState = 'pending' | 'delivered' | 'failed';
export type QueueMode = 'ok' | 'unavailable' | 'timeout' | 'accept_then_drop';

export interface Profile {
  login: string;
  role: 'clinic_admin' | 'dispatcher';
  clinic: { code: string; name: string } | null;
}

export interface RequestView {
  id: string;
  number: number;
  eventId: string;
  clinic: { code: string; name: string };
  text: string;
  status: Status;
  route: Route | null;
  decidedBy: 'auto' | 'dispatcher' | null;
  replyText: string | null;
  revision: number;
  triage: {
    route: Route;
    score: number;
    replyDraft: string;
    reason: string;
    source: 'ollama' | 'simulator';
    model: string;
    fallbackReason: string | null;
    handoffReason: string | null;
  } | null;
  clarifications: { revision: number; question: string; answer: string | null }[];
  delivery: 'not_queued' | DeliveryState;
  reroute: DeliveryState | null;
  createdAt: string;
}

export interface RequestCard extends RequestView {
  attempts: {
    kind: 'deliver' | 'reroute';
    attempt: number;
    startedAt: string;
    durationMs: number;
    httpStatus: number | null;
    error: string | null;
  }[];
}

export interface RequestPage {
  items: RequestView[];
  page: number;
  pageSize: number;
  total: number;
}

export interface ReceivedEvent {
  route: 'already_accepted' | null;
  request: RequestView;
}

export interface Undelivered {
  clinic: string;
  registeredNotDelivered: number;
  waitingForQueue: number;
  waitingForPeopleOrTriage: number;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, method = 'GET', body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      ...(body && {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  } catch {
    throw new ApiError(0, 'Нет связи с сервером. Проверьте подключение и повторите.');
  }
  if (response.status === 204) return undefined as T;
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = (data as { detail?: string } | null)?.detail;
    throw new ApiError(response.status, detail ?? 'Сервер не смог выполнить запрос');
  }
  return data as T;
}
