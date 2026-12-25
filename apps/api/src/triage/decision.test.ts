import { describe, expect, it } from 'vitest';
import { decide, type DecisionInput } from './decision.js';

const settings = { autoDispatchEnabled: true, minScore: 0.8 };
const confident: DecisionInput = {
  route: 'it',
  confidence: 0.95,
  source: 'ollama',
  keywordServices: ['it'],
  answeredClarifications: 0,
};
const run = (change: Partial<DecisionInput>, override = {}) =>
  decide({ ...confident, ...change }, { ...settings, ...override });

describe('правило автоматического решения', () => {
  it('уверенный ответ модели применяется сам, score равен confidence', () => {
    expect(run({})).toEqual({ score: 0.95, handoffReason: null });
    expect(run({ route: 'clarification', keywordServices: [] }).handoffReason).toBeNull();
  });

  it('граница порога: ровно 0.8 проходит, чуть ниже нет', () => {
    expect(run({ confidence: 0.8 }).handoffReason).toBeNull();
    expect(run({ confidence: 0.799 })).toEqual({ score: 0.799, handoffReason: 'low_confidence' });
  });

  it('ключевые слова другой службы ограничивают score', () => {
    const conflict = { score: 0.5, handoffReason: 'keyword_conflict' };
    expect(run({ keywordServices: ['facilities'] })).toEqual(conflict);
    expect(run({ keywordServices: ['facilities'], confidence: 0.3 }).score).toBe(0.3);
  });

  it('слова обеих служб: спорная заявка, решает диспетчер', () => {
    expect(run({ keywordServices: ['it', 'facilities'] }).handoffReason).toBe('keyword_conflict');
  });

  it('отсутствие слов и маршрут «уточнение» конфликтом не считаются', () => {
    expect(run({ keywordServices: [] }).handoffReason).toBeNull();
    expect(run({ route: 'clarification' }).handoffReason).toBeNull();
  });

  it('ответ имитатора всегда идёт диспетчеру', () => {
    expect(run({ source: 'simulator' })).toEqual({ score: 0.5, handoffReason: 'simulator' });
  });

  it('после двух ответов заявителя третий вопрос задаёт только диспетчер', () => {
    const question: Partial<DecisionInput> = { route: 'clarification', keywordServices: [] };
    expect(run({ ...question, answeredClarifications: 1 }).handoffReason).toBeNull();
    expect(run({ ...question, answeredClarifications: 2 })).toEqual({
      score: 0.95,
      handoffReason: 'clarification_limit',
    });
    expect(run({ answeredClarifications: 2 }).handoffReason).toBeNull();
  });

  it('при выключенной автоотправке всё решает диспетчер', () => {
    expect(run({}, { autoDispatchEnabled: false }).handoffReason).toBe('auto_dispatch_disabled');
  });
});
