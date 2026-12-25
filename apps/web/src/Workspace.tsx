import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  api,
  type Profile,
  type RequestPage,
  type RequestView,
  type Status,
  type Undelivered,
} from './api';
import { DemoPanel } from './DemoPanel';
import { DELIVERY, HANDOFF, ROUTES, STATUSES } from './labels';
import { RequestDetails } from './RequestDetails';
import { RequestForm } from './RequestForm';
import { Badge, Button, dateTime, ErrorText, Field, inputClass, type Tone } from './ui';

const REFRESH_MS = 3000;

export const DELIVERY_TONE: Record<RequestView['delivery'], Tone> = {
  not_queued: 'neutral',
  pending: 'wait',
  delivered: 'good',
  failed: 'bad',
};

export function Workspace({ profile }: { profile: Profile }) {
  const isDispatcher = profile.role === 'dispatcher';
  const [status, setStatus] = useState<Status | ''>(isDispatcher ? 'awaiting_decision' : '');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);

  const list = useQuery({
    queryKey: ['requests', status, page],
    queryFn: () =>
      api<RequestPage>(`/requests?page=${page}&pageSize=20${status && `&status=${status}`}`),
    refetchInterval: REFRESH_MS,
    placeholderData: keepPreviousData,
  });
  const undelivered = useQuery({
    queryKey: ['undelivered'],
    queryFn: () => api<Undelivered[]>('/stats/undelivered'),
    refetchInterval: REFRESH_MS,
  });

  const filter = (value: Status | '') => {
    setStatus(value);
    setPage(1);
  };
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / 20));

  return (
    <main className="mx-auto grid max-w-6xl items-start gap-4 p-4 lg:grid-cols-[20rem_1fr]">
      <div className="min-w-0 space-y-4">
        {profile.clinic && <RequestForm clinic={profile.clinic.code} onOpen={setOpenId} />}
        <section className="rounded-lg border border-slate-300 bg-white p-4">
          <h2 className="font-semibold">Приняты, но не доставлены</h2>
          <ErrorText error={undelivered.error} />
          <dl className="mt-2 space-y-1 text-sm">
            {undelivered.data?.map((row) => (
              <div key={row.clinic} className="flex justify-between gap-2">
                <dt>{row.clinic}</dt>
                <dd className="tabular-nums">
                  {row.registeredNotDelivered}
                  {row.waitingForQueue > 0 && (
                    <span className="text-slate-700">, ждут очередь: {row.waitingForQueue}</span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>
        {isDispatcher && <DemoPanel />}
      </div>

      <div className="min-w-0 space-y-4">
        {openId && (
          <RequestDetails
            key={openId}
            id={openId}
            isDispatcher={isDispatcher}
            onClose={() => setOpenId(null)}
          />
        )}
        <section className="rounded-lg border border-slate-300 bg-white">
          <div className="flex flex-wrap items-end justify-between gap-3 p-4">
            <h2 className="font-semibold">Заявки{list.data && ` (${list.data.total})`}</h2>
            <Field label="Показать">
              <select
                className={inputClass}
                value={status}
                onChange={(event) => filter(event.target.value as Status | '')}
              >
                <option value="">Все</option>
                {Object.entries(STATUSES).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {list.error && (
            <div className="px-4 pb-4">
              <ErrorText error={list.error} />
            </div>
          )}
          {list.isPending && <p className="px-4 pb-4 text-sm">Загружаем заявки…</p>}
          {list.data?.items.length === 0 && (
            <p className="px-4 pb-4 text-sm text-slate-700">
              {status ? 'Заявок с таким состоянием нет.' : 'Заявок пока нет.'}
            </p>
          )}
          <ul className="divide-y divide-slate-200 border-t border-slate-200">
            {list.data?.items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  aria-current={item.id === openId}
                  className="block w-full px-4 py-3 text-left hover:bg-slate-50 aria-[current=true]:bg-teal-50"
                  onClick={() => setOpenId(item.id)}
                >
                  <span className="block text-sm text-slate-700">
                    № {item.number}, {item.clinic.name}, {dateTime(item.createdAt)}
                  </span>
                  <span className="line-clamp-2 break-words">{item.text}</span>
                  <span className="mt-1 flex flex-wrap gap-1.5">
                    <Badge tone={item.status === 'confirmed' ? 'neutral' : 'wait'}>
                      {STATUSES[item.status]}
                      {item.status === 'confirmed' && item.route && `: ${ROUTES[item.route]}`}
                    </Badge>
                    <Badge tone={DELIVERY_TONE[item.delivery]}>{DELIVERY[item.delivery]}</Badge>
                    {item.reroute === 'pending' && (
                      <Badge tone="wait">Исправление ожидает очередь</Badge>
                    )}
                    {item.reroute === 'failed' && <Badge tone="bad">Исправление отклонено</Badge>}
                    {item.decidedBy === 'auto' && <Badge>Автоматически</Badge>}
                    {item.decidedBy === 'dispatcher' && <Badge>Выбрал диспетчер</Badge>}
                    {item.triage?.source === 'simulator' && <Badge tone="wait">Имитатор</Badge>}
                  </span>
                  {item.status === 'awaiting_decision' && item.triage?.handoffReason && (
                    <span className="mt-1 block text-sm text-slate-700">
                      Причина: {HANDOFF[item.triage.handoffReason]}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <nav
              aria-label="Страницы"
              className="flex items-center gap-3 border-t border-slate-200 p-4"
            >
              <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Назад
              </Button>
              <span className="text-sm">
                {page} из {pages}
              </span>
              <Button
                variant="secondary"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                Вперёд
              </Button>
            </nav>
          )}
        </section>
      </div>
    </main>
  );
}
