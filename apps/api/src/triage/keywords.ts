import type { Service, TriageInput } from './triage.types.js';

/** Начала слов. Совпадение только с начала слова, иначе «экран» считался бы краном. */
const STEMS: Record<Service, string[]> = {
  it: [
    'принтер',
    'сканер',
    'компьютер',
    'ноутбук',
    'монитор',
    'экран',
    'клавиатур',
    'мышк',
    'интернет',
    'вайфай',
    'wifi',
    'сервер',
    'программ',
    'парол',
    'логин',
    'почт',
    'картридж',
  ],
  facilities: [
    'кран',
    'протек',
    'течет',
    'течь',
    'труб',
    'засор',
    'унитаз',
    'раковин',
    'розетк',
    'ламп',
    'светильник',
    'двер',
    'замок',
    'замк',
    'окно',
    'окна',
    'отоплен',
    'кондиционер',
    'вентиляц',
    'мебел',
    'потол',
    'лифт',
  ],
};

/** Службы, на которые указывают слова заявки и ответов заявителя. */
export function servicesByKeywords({ text, clarifications }: TriageInput): Service[] {
  const words = [text, ...clarifications.map((item) => item.answer)]
    .join(' ')
    .toLowerCase()
    .replaceAll('ё', 'е')
    .split(/[^\p{L}\p{N}]+/u);
  const mentions = (service: Service) =>
    STEMS[service].some((stem) => words.some((word) => word.startsWith(stem)));
  return (['it', 'facilities'] as const).filter(mentions);
}
