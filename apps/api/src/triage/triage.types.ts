export type Route = 'it' | 'facilities' | 'clarification';
export type Service = Exclude<Route, 'clarification'>;
export type TriageSource = 'ollama' | 'simulator';

export interface TriageInput {
  text: string;
  /** Только отвеченные вопросы, по порядку. */
  clarifications: { question: string; answer: string }[];
}

export interface TriageAnswer {
  route: Route;
  /** Самооценка модели от 0 до 1, это не вероятность. */
  confidence: number;
  replyDraft: string;
  reason: string;
}

export interface TriageProvider {
  readonly source: TriageSource;
  readonly model: string;
  classify(input: TriageInput): Promise<TriageAnswer>;
}
