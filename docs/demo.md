# Сценарий показа, 20 минут

## Подготовка, за 10 минут до начала
```bash
docker compose up -d --build --wait
curl -s http://localhost:11434/api/chat -d '{"model":"qwen3:8b","stream":false,"think":false,"keep_alive":"2h","options":{"num_predict":1},"messages":[{"role":"user","content":"привет"}]}' > /dev/null
```
Вторая команда загружает модель. Без неё первая заявка может ждать до минуты. Откройте два окна браузера, второе приватное: `admin-mhc` и `dispatcher`.

## Ход
| Минуты | Действие | Что сказать |
|---|---|---|
| 0–2 | Схема из `architecture.md` | Приём не зависит от модели и очереди |
| 2–6 | Диспетчер: очередь «Недоступна (503)». Администратор: E01 | Номер выдан сразу. «Зарегистрирована» и «Ожидает очередь» это разные состояния |
| 6–8 | Очередь «Работает», ждём до минуты | Доставка прошла сама, в истории видны попытки |
| 8–9 | Ввести тот же текст ещё раз | «Ранее принятая заявка», номер прежний. Другой случай можно создать кнопкой |
| 9–12 | «В кабинете опять проблема», ответить на вопрос | Вопрос задан автоматически, потом повторный разбор |
| 12–14 | Диспетчер исправляет маршрут | Меняется та же задача, второй нет |
| 14–17 | SQL недоставленных, таблицы ниже, `pnpm test` | Дубль отсекает ограничение БД |
| 17–20 | `ollama.provider.ts`, `decision.ts`, `reports/model.md` | Модель предлагает, правило в коде решает; известные ошибки модели |

```bash
docker compose exec -T postgres psql -U postgres -d clinic < sql/undelivered_by_clinic.sql
docker compose exec postgres psql -U postgres -d clinic -c "SELECT number, event_id, status, route, decided_by FROM app.requests ORDER BY number DESC LIMIT 5"
docker compose exec postgres psql -U postgres -d clinic -c "SELECT kind, status, attempts, last_error FROM app.outbox ORDER BY id DESC LIMIT 5"
curl -s http://localhost:3200/tasks
```

Отказ модели, не останавливая Ollama: `OLLAMA_URL=http://host.docker.internal:9 docker compose up -d worker`. Вернуть: `docker compose up -d worker`.

**Решение, которое пересмотрели:** сначала каждый маршрут подтверждал диспетчер (запись 4 в `decisions.md`), затем уверенные заявки стали уходить сами (11 и 14).

## Где менять
| Что просят | Файл | Проверка |
|---|---|---|
| Новое слово или правило имитатора | `apps/api/src/triage/keywords.ts` | `simulator.provider.test.ts` |
| Порог автоотправки | `.env`, `AUTO_DISPATCH_MIN_SCORE` | `pnpm evaluate` |
| Условие передачи диспетчеру | `apps/api/src/triage/decision.ts` | `decision.test.ts` |
| Инструкция модели | `apps/api/src/triage/ollama.provider.ts` | `pnpm evaluate` |
| Пауза между повторами | `apps/api/src/delivery/backoff.ts` | `delivery.test.ts` |
| Какие ответы очереди повторять | `classifyStatus` в `delivery/queue.client.ts` | `delivery.test.ts` |
| Новая служба | `triage.types.ts`, схемы Zod, CHECK в новой миграции, `keywords.ts`, инструкция, `labels.ts`, имитатор очереди | весь `pnpm check` |

Порядок: сначала тест, который показывает проблему, затем правка, затем `pnpm check` и пересборка `docker compose up -d --build --wait`.

## Отчёт «до и после»
`pnpm examples before`, правка, `pnpm examples after`: отчёты появятся в `reports/`. К ним одна запись:

```text
Входные данные:
Что ожидалось:
Что получено до:
Причина (файл и строка):
Что изменено:
Что получено после:
Какие проверки повторены:
```
