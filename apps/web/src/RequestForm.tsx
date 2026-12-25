import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type ReceivedEvent } from './api';
import { Button, ErrorText, Field, inputClass } from './ui';

const newEventId = () => `WEB-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

export function RequestForm({ clinic, onOpen }: { clinic: string; onOpen: (id: string) => void }) {
  const client = useQueryClient();
  const [eventId, setEventId] = useState(newEventId);
  const [text, setText] = useState('');
  const send = useMutation({
    mutationFn: () => api<ReceivedEvent>('/requests', 'POST', { eventId, clinic, text }),
    onSuccess: () => client.invalidateQueries(),
  });
  const received = send.data;
  const repeated = received?.route === 'already_accepted';

  return (
    <section className="rounded-lg border border-slate-300 bg-white p-4">
      <h2 className="font-semibold">Новая заявка</h2>
      <form
        className="mt-3 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          send.mutate();
        }}
      >
        <Field label="Что случилось и где">
          <textarea
            className={inputClass}
            rows={3}
            required
            maxLength={5000}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </Field>
        <Field label="ID события (при повторе не меняйте)">
          <input
            className={inputClass}
            required
            maxLength={100}
            value={eventId}
            onChange={(event) => setEventId(event.target.value)}
          />
        </Field>
        <ErrorText error={send.error} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={send.isPending}>
            {send.isPending ? 'Отправляем…' : received ? 'Отправить ещё раз' : 'Отправить заявку'}
          </Button>
          {received && (
            <Button
              variant="secondary"
              onClick={() => {
                send.reset();
                setText('');
                setEventId(newEventId());
              }}
            >
              Новая заявка
            </Button>
          )}
        </div>
      </form>
      <div role="status">
        {received && (
          <div
            className={`mt-3 rounded-md p-3 text-sm ${repeated ? 'bg-amber-50' : 'bg-emerald-50'}`}
          >
            <p className="font-semibold">
              {repeated ? 'Ранее принятая заявка' : 'Заявка зарегистрирована'} №{' '}
              {received.request.number}
            </p>
            <p className="mt-1">
              {repeated
                ? 'Это событие уже приняли, вторая заявка не создана.'
                : 'Она сохранена и не потеряется, даже если служба сейчас недоступна.'}
            </p>
            <button
              type="button"
              className="mt-1 min-h-6 font-medium text-teal-900 underline"
              onClick={() => onOpen(received.request.id)}
            >
              Открыть заявку
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
