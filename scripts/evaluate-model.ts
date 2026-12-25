import { readFileSync, writeFileSync } from 'node:fs';
import { signIn, waitForTriage, type Received, type RequestView } from './client.ts';

/** Прогоняет examples/labeled.json через стенд и показывает, что дал бы каждый порог. */
const samples = JSON.parse(readFileSync('examples/labeled.json', 'utf8')) as {
  text: string;
  expected: string;
  note?: string;
}[];
const call = await signIn('admin-mhc');
const run = Date.now().toString(36);

const ids: string[] = [];
for (const [index, { text }] of samples.entries()) {
  const body = { eventId: `EVAL-${run}-${index}`, clinic: 'mhc', text };
  ids.push((await call<Received>('/requests', body)).data.request.id);
}
type Triage = NonNullable<RequestView['triage']>;
const results: ((typeof samples)[number] & Triage & { correct: boolean })[] = [];
for (const [index, sample] of samples.entries()) {
  const triage = (await waitForTriage(call, ids[index]!)).triage!;
  results.push({ ...sample, ...triage, correct: triage.route === sample.expected });
}

const thresholds = [0.6, 0.7, 0.8, 0.9, 0.95].map((threshold) => {
  const auto = results.filter((item) => item.score >= threshold);
  const wrong = auto.filter((item) => !item.correct).length;
  return `| ${threshold} | ${auto.length} из ${results.length} | ${wrong} |`;
});
const report = `# Оценка модели на размеченном наборе

Дата: ${new Date().toISOString()}. Команда: \`pnpm evaluate\`. Тексты вымышленные.
Верный маршрут: ${results.filter((item) => item.correct).length} из ${results.length}.

| Порог | Решено автоматически | Из них неверно |
|---|---|---|
${thresholds.join('\n')}

| Текст | Ожидалось | Получено | score | Источник | Верно |
|---|---|---|---|---|---|
${results
  .map(
    (item) =>
      `| ${item.text}${item.note ? ` (${item.note})` : ''} | ${item.expected} | ${item.route} | ${item.score.toFixed(2)} | ${item.source} | ${item.correct ? 'да' : '**НЕТ**'} |`,
  )
  .join('\n')}
`;
writeFileSync('reports/model.md', report);
console.log(report);
