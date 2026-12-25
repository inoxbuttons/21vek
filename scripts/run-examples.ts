import { readFileSync, writeFileSync } from 'node:fs';
import { signIn, waitForTriage, type Received } from './client.ts';

/**
 * Подаёт события из examples/events.json на стенд и сверяет маршруты.
 * К ID добавляется метка прогона, чтобы проверку можно было повторять на тех же данных.
 */
const [name = 'examples'] = process.argv.slice(2);
if (!/^[\w-]+$/.test(name)) throw new Error('Имя отчёта: буквы, цифры, дефис');
const events = JSON.parse(readFileSync('examples/events.json', 'utf8')) as {
  eventId: string;
  clinic: string;
  text: string;
  expected: string;
}[];
const run = Date.now().toString(36);
const rows: string[] = [];
let failed = 0;

for (const { eventId, clinic, text, expected } of events) {
  const call = await signIn(`admin-${clinic}`);
  const { status, data } = await call<Received>('/requests', {
    eventId: `${eventId}-${run}`,
    clinic,
    text,
  });
  const request = await waitForTriage(call, data.request.id);
  const actual = data.route ?? request.triage!.route;
  const passed = actual === expected && status === (expected === 'already_accepted' ? 200 : 201);
  if (!passed) failed += 1;
  const { score, source, handoffReason } = request.triage!;
  rows.push(
    `| ${eventId} | ${clinic} | ${text} | ${expected} | ${actual} | ${passed ? 'да' : '**НЕТ**'} | ${status} | № ${request.number} | ${score.toFixed(2)} | ${source} | ${handoffReason ?? 'автоматически'} |`,
  );
}

const report = `# Прогон входных примеров

Дата: ${new Date().toISOString()}. Команда: \`pnpm examples ${name}\`.
Совпало: ${events.length - failed} из ${events.length}.

| Событие | Клиника | Текст | Ожидалось | Получено | Совпало | HTTP | Заявка | score | Источник | Решение |
|---|---|---|---|---|---|---|---|---|---|---|
${rows.join('\n')}
`;
writeFileSync(`reports/${name}.md`, report);
console.log(report);
process.exitCode = failed ? 1 : 0;
