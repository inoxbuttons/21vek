import { Injectable } from '@nestjs/common';
import { UNTRUSTED_MAX_SCORE } from './decision.js';
import { servicesByKeywords } from './keywords.js';
import { SERVICE_REPLIES } from './replies.js';
import type { Route, TriageAnswer, TriageInput, TriageProvider } from './triage.types.js';

const REPLIES: Record<Route, string> = {
  ...SERVICE_REPLIES,
  clarification: 'Уточните, пожалуйста, что именно сломалось и где это находится.',
};

/** Замена модели на правилах. Ответ всегда помечен `simulator`, поэтому решение остаётся диспетчеру. */
@Injectable()
export class SimulatorTriageProvider implements TriageProvider {
  readonly source = 'simulator';
  readonly model = 'keywords';

  classify(input: TriageInput): Promise<TriageAnswer> {
    const services = servicesByKeywords(input);
    const [only] = services;
    const route: Route = only && services.length === 1 ? only : 'clarification';
    const reasons = ['Нет знакомых ключевых слов', 'Ключевые слова одной службы'];
    return Promise.resolve({
      route,
      confidence: UNTRUSTED_MAX_SCORE,
      replyDraft: REPLIES[route],
      reason: reasons[services.length] ?? 'Ключевые слова обеих служб',
    });
  }
}
