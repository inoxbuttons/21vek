import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type RequestCard, type Route, type Service } from './api';
import { ATTEMPT_ERRORS, DELIVERY, HANDOFF, ROUTES, STATUSES } from './labels';
import { Badge, Button, dateTime, ErrorText, Field, inputClass } from './ui';

interface Props {
  id: string;
  isDispatcher: boolean;
  onClose: () => void;
}

export function RequestDetails({ id, isDispatcher, onClose }: Props) {
  const card = useQuery({
    queryKey: ['request', id],
    queryFn: () => api<RequestCard>(`/requests/${id}`),
    refetchInterval: 3000,
  });
  const request = card.data;
  const section = useRef<HTMLElement>(null);
  // Карточка открывается над списком: из его нижней части её иначе не видно.
  useEffect(() => section.current?.scrollIntoView({ block: 'nearest' }), []);

  return (
    <section
      aria-label="Карточка заявки"
      className="rounded-lg border border-teal-800 bg-white p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-semibold">
          {request ? `Заявка № ${request.number}, ${request.clinic.name}` : 'Заявка'}
        </h2>
        <Button variant="secondary" onClick={onClose}>
          Закрыть
        </Button>
      </div>
      {card.isPending && <p className="text-sm">Загружаем…</p>}
      <ErrorText error={card.error} />
      {request && (
        <div className="mt-2 space-y-4">
          <p className="break-words whitespace-pre-wrap">{request.text}</p>
          <Steps request={request} />
          {request.replyText && (
            <p className="text-sm">
              <strong>Ответ заявителю:</strong> {request.replyText}
            </p>
          )}
          <Triage request={request} />
          <Clarifications request={request} />
          {/* key: при новой revision форма начинается заново, старый черновик к ней не относится. */}
          <Actions
            key={`${request.revision}-${request.status}`}
            request={request}
            isDispatcher={isDispatcher}
          />
          <Attempts request={request} />
        </div>
      )}
    </section>
  );
}

/** Регистрация и доставка показаны отдельными шагами: первое не означает второе. */
function Steps({ request }: { request: RequestCard }) {
  const delivered = request.delivery === 'delivered';
  const steps: { title: string; done: boolean; text: string }[] = [
    { title: 'Зарегистрирована', done: true, text: dateTime(request.createdAt) },
    {
      title: 'Маршрут',
      done: request.status === 'confirmed',
      text:
        request.status === 'confirmed' && request.route
          ? `${ROUTES[request.route]}, ${request.decidedBy === 'auto' ? 'автоматически' : 'выбрал диспетчер'}`
          : STATUSES[request.status],
    },
    { title: 'Доставка', done: delivered, text: DELIVERY[request.delivery] },
  ];
  if (request.reroute) {
    steps.push({
      title: 'Исправление маршрута',
      done: request.reroute === 'delivered',
      text: request.reroute === 'delivered' ? 'Передано в очередь' : DELIVERY[request.reroute],
    });
  }
  return (
    <ol className="grid gap-2 sm:grid-cols-3">
      {steps.map((step) => (
        <li
          key={step.title}
          className={`border-t-4 pt-2 text-sm ${step.done ? 'border-teal-800' : 'border-slate-300'}`}
        >
          <span className="block font-semibold">
            {step.done && <span aria-hidden="true">✓ </span>}
            {step.title}
          </span>
          {step.text}
        </li>
      ))}
    </ol>
  );
}

function Triage({ request: { triage } }: { request: RequestCard }) {
  if (!triage) return null;
  return (
    <div className="rounded-md bg-slate-100 p-3 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <strong>Предложение: {ROUTES[triage.route]}</strong>
        <Badge tone={triage.source === 'simulator' ? 'wait' : 'neutral'}>
          {triage.source === 'simulator' ? 'Имитатор' : `Модель ${triage.model}`}
        </Badge>
        <span>оценка {triage.score.toFixed(2)}</span>
      </p>
      <p className="mt-1">{triage.reason}</p>
      {triage.handoffReason && (
        <p className="mt-1">Передано диспетчеру: {HANDOFF[triage.handoffReason]}.</p>
      )}
    </div>
  );
}

function Clarifications({ request: { clarifications } }: { request: RequestCard }) {
  if (clarifications.length === 0) return null;
  return (
    <dl className="space-y-2 text-sm">
      {clarifications.map((item) => (
        <div key={item.revision}>
          <dt className="font-medium">Вопрос: {item.question}</dt>
          <dd>{item.answer ? `Ответ: ${item.answer}` : 'Ответа пока нет'}</dd>
        </div>
      ))}
    </dl>
  );
}

function Attempts({ request: { attempts } }: { request: RequestCard }) {
  if (attempts.length === 0) return null;
  return (
    <details>
      <summary className="cursor-pointer text-sm font-medium">
        Попытки доставки ({attempts.length})
      </summary>
      <ul className="mt-2 space-y-1 text-sm">
        {attempts.map((item) => (
          <li key={`${item.kind}-${item.attempt}`}>
            {dateTime(item.startedAt)},{' '}
            {item.kind === 'reroute' ? 'исправление маршрута' : 'доставка'}, попытка {item.attempt}:{' '}
            {item.error === null
              ? 'принята очередью'
              : (ATTEMPT_ERRORS[item.error] ?? `ответ ${item.httpStatus ?? 'не получен'}`)}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Actions({ request, isDispatcher }: { request: RequestCard; isDispatcher: boolean }) {
  const client = useQueryClient();
  const action = useMutation({
    mutationFn: ({ path, body }: { path: string; body: object }) =>
      api<RequestCard>(`/requests/${request.id}/${path}`, 'POST', body),
    // И при 409: карточка устарела, её надо обновить.
    onSettled: () => client.invalidateQueries(),
  });
  const send = (path: string, body: object = {}) =>
    action.mutate({ path, body: { ...body, revision: request.revision } });
  const form = { send, busy: action.isPending };

  let content: ReactNode = null;
  if (isDispatcher && request.status === 'awaiting_decision') {
    content = <DecisionForm request={request} {...form} />;
  } else if (!isDispatcher && request.status === 'needs_clarification') {
    content = <AnswerForm {...form} />;
  } else if (isDispatcher && request.status === 'confirmed') {
    content = (
      <>
        {(request.delivery === 'failed' || request.reroute === 'failed') && (
          <Button disabled={action.isPending} onClick={() => send('delivery/retry')}>
            Отправить в очередь снова
          </Button>
        )}
        <RerouteForm route={request.route === 'it' ? 'facilities' : 'it'} {...form} />
      </>
    );
  }
  if (!content) return null;
  return (
    <div className="space-y-3 border-t border-slate-200 pt-4">
      {content}
      <ErrorText error={action.error} />
    </div>
  );
}

interface FormProps {
  send: (path: string, body?: object) => void;
  busy: boolean;
}

function DecisionForm({ request, send, busy }: FormProps & { request: RequestCard }) {
  const [route, setRoute] = useState<Route>(request.triage?.route ?? 'it');
  const [replyText, setReplyText] = useState(request.triage?.replyDraft ?? '');
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        send('decision', { route, replyText });
      }}
    >
      <Field label="Маршрут">
        <select
          className={inputClass}
          value={route}
          onChange={(event) => setRoute(event.target.value as Route)}
        >
          {Object.entries(ROUTES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <Field label={route === 'clarification' ? 'Вопрос заявителю' : 'Ответ заявителю'}>
        <textarea
          className={inputClass}
          rows={2}
          required
          maxLength={1000}
          value={replyText}
          onChange={(event) => setReplyText(event.target.value)}
        />
      </Field>
      <Button type="submit" disabled={busy}>
        {route === 'clarification' ? 'Задать вопрос' : 'Подтвердить маршрут'}
      </Button>
    </form>
  );
}

function AnswerForm({ send, busy }: FormProps) {
  const [answer, setAnswer] = useState('');
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        send('clarification', { answer });
      }}
    >
      <Field label="Ваш ответ">
        <textarea
          className={inputClass}
          rows={2}
          required
          maxLength={5000}
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
        />
      </Field>
      <Button type="submit" disabled={busy}>
        Ответить
      </Button>
    </form>
  );
}

function RerouteForm({ route, send, busy }: FormProps & { route: Service }) {
  const [reason, setReason] = useState('');
  return (
    <details>
      <summary className="cursor-pointer text-sm font-medium">
        Исправить маршрут на «{ROUTES[route]}»
      </summary>
      <form
        className="mt-2 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          send('reroute', { route, reason });
        }}
      >
        <Field label="Причина исправления">
          <input
            className={inputClass}
            required
            maxLength={1000}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
        <Button type="submit" disabled={busy}>
          Исправить маршрут
        </Button>
      </form>
    </details>
  );
}
