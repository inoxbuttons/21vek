import { z } from 'zod';
import { text } from '../common/text.js';
import type { HandoffReason } from '../triage/decision.js';
import type { Route, TriageSource } from '../triage/triage.types.js';

export const REQUEST_STATUSES = [
  'registered',
  'awaiting_decision',
  'needs_clarification',
  'confirmed',
] as const;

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

/** `revision`, которую видел сотрудник: решение по устаревшей карточке отклоняется. */
const revision = z.number().int().min(1);

export const decisionSchema = z.object({
  route: z.enum(['it', 'facilities', 'clarification']),
  replyText: text(1000),
  revision,
});
export type DecisionRequest = z.infer<typeof decisionSchema>;

export const clarificationSchema = z.object({ answer: text(5000), revision });
export type ClarificationRequest = z.infer<typeof clarificationSchema>;

/** Предложение модели или имитатора для текущей revision. */
export interface TriageView {
  route: Route;
  confidence: number;
  score: number;
  replyDraft: string;
  reason: string;
  source: TriageSource;
  model: string;
  fallbackReason: string | null;
  /** Почему решает диспетчер. `null`: маршрут применён автоматически. */
  handoffReason: HandoffReason | null;
}

export interface RequestView {
  id: string;
  number: number;
  eventId: string;
  clinic: { code: string; name: string };
  text: string;
  status: (typeof REQUEST_STATUSES)[number];
  route: Route | null;
  decidedBy: 'auto' | 'dispatcher' | null;
  replyText: string | null;
  revision: number;
  triage: TriageView | null;
  clarifications: { revision: number; question: string; answer: string | null }[];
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
