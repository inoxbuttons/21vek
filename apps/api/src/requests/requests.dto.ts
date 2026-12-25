import { z } from 'zod';

export const REQUEST_STATUSES = [
  'registered',
  'awaiting_decision',
  'needs_clarification',
  'confirmed',
] as const;

/** PostgreSQL не хранит нулевой символ в text: без проверки такой ввод дал бы 500. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes('\0'), 'Недопустимый символ');

export const createRequestSchema = z.object({
  eventId: text(100),
  /** Код клиники. Только сверяется с учётной записью, права по нему не определяются. */
  clinic: text(50),
  text: text(5000),
});
export type CreateRequest = z.infer<typeof createRequestSchema>;

export const listRequestsSchema = z.object({
  clinic: text(50).optional(),
  status: z.enum(REQUEST_STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListRequests = z.infer<typeof listRequestsSchema>;

export interface RequestView {
  id: string;
  number: number;
  eventId: string;
  clinic: { code: string; name: string };
  text: string;
  status: (typeof REQUEST_STATUSES)[number];
  route: 'it' | 'facilities' | 'clarification' | null;
  decidedBy: 'auto' | 'dispatcher' | null;
  replyText: string | null;
  revision: number;
  delivery: 'not_queued' | 'pending' | 'delivered' | 'failed';
  createdAt: Date;
  updatedAt: Date;
}

export interface RequestPage {
  items: RequestView[];
  page: number;
  pageSize: number;
  total: number;
}

/** `route` относится к событию, а не к заявке: у прежней заявки остаётся её собственный маршрут. */
export interface ReceivedEvent {
  route: 'already_accepted' | null;
  request: RequestView;
}
