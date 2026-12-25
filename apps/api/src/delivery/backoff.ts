const BASE_SECONDS = 2;
const MAX_SECONDS = 60;

/** Пауза перед повтором: 2, 4, 8 … 60 с. Разброс вниз до половины, чтобы заявки не били в очередь разом. */
export function backoffSeconds(attempt: number, random: () => number = Math.random): number {
  const pause = Math.min(MAX_SECONDS, BASE_SECONDS * 2 ** (attempt - 1));
  return pause * (0.5 + random() / 2);
}
