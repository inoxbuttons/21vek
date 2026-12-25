import type { Route, Service, TriageSource } from './triage.types.js';

/** Верхняя граница score, когда ответу модели нельзя доверять. Порог автоотправки всегда выше. */
export const UNTRUSTED_MAX_SCORE = 0.5;
export const MAX_CLARIFICATION_ROUNDS = 2;

export type HandoffReason =
  | 'auto_dispatch_disabled'
  | 'clarification_limit'
  | 'simulator'
  | 'keyword_conflict'
  | 'low_confidence';

export interface DecisionInput {
  route: Route;
  confidence: number;
  source: TriageSource;
  /** Службы, на которые указывают ключевые слова. */
  keywordServices: Service[];
  /** Сколько раз заявитель уже ответил на уточнение. */
  answeredClarifications: number;
}

export interface DecisionSettings {
  autoDispatchEnabled: boolean;
  minScore: number;
}

export interface Decision {
  score: number;
  /** `null`: маршрут применяется автоматически. Иначе решает диспетчер, и вот почему. */
  handoffReason: HandoffReason | null;
}

/** Единственное место, где решается, применять ли маршрут без человека. */
export function decide(input: DecisionInput, settings: DecisionSettings): Decision {
  const { route, confidence, source, keywordServices, answeredClarifications } = input;
  // Слова обеих служб тоже конфликт: на таких текстах модель уверена напрасно, см. reports/model-before.md.
  const keywordConflict =
    route !== 'clarification' && keywordServices.some((service) => service !== route);
  const untrusted = source === 'simulator' || keywordConflict;
  const score = untrusted ? Math.min(confidence, UNTRUSTED_MAX_SCORE) : confidence;

  const handoffReason = (): HandoffReason | null => {
    if (!settings.autoDispatchEnabled) return 'auto_dispatch_disabled';
    if (route === 'clarification' && answeredClarifications >= MAX_CLARIFICATION_ROUNDS) {
      return 'clarification_limit';
    }
    if (score >= settings.minScore) return null;
    if (source === 'simulator') return 'simulator';
    return keywordConflict ? 'keyword_conflict' : 'low_confidence';
  };
  return { score, handoffReason: handoffReason() };
}
