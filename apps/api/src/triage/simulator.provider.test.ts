import { describe, expect, it } from 'vitest';
import { SimulatorTriageProvider } from './simulator.provider.js';

const route = async (text: string, answer?: string) => {
  const clarifications = answer ? [{ question: 'Что сломалось?', answer }] : [];
  return (await new SimulatorTriageProvider().classify({ text, clarifications })).route;
};

describe('имитатор', () => {
  it.each([
    ['Не печатает принтер регистратуры', 'it'],
    ['Протекает кран в подсобке', 'facilities'],
    ['В кабинете опять проблема', 'clarification'],
    ['Погас экран', 'it'],
    ['ПОТЁК ПОТОЛОК', 'facilities'],
    ['Кран протёк на компьютер', 'clarification'],
  ])('%s: %s', async (text, expected) => {
    expect(await route(text)).toBe(expected);
  });

  it('учитывает ответ заявителя', async () => {
    expect(await route('В кабинете опять проблема', 'Не включается монитор')).toBe('it');
  });
});
