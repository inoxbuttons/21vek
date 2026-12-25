/** Тот же текст за это время считаем повторной отправкой, позже это уже новая поломка. */
export const SAME_TEXT_HOURS = 24;

/** Регистр, пробелы, «ё» и знаки препинания не делают заявку другой. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
