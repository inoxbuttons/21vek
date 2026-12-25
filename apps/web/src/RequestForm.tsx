import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type ReceivedEvent } from './api';
import { Button, dateTime, ErrorText, Field, inputClass } from './ui';

interface NewRequest {
  text: string;
  /** Человек видел эту заявку с тем же текстом и подтвердил, что у него другой случай. */
  notDuplicateOf?: string;
}

export function RequestForm({ clinic, onOpen }: { clinic: string; onOpen: (id: string) => void }) {
  const client = useQueryClient();
  const [text, setText] = useState('');
  const send = useMutation({
    mutationFn: (request: NewRequest) =>
      api<ReceivedEvent>('/requests', 'POST', { clinic, ...request }),
    onSuccess: ({ route }) => {
      if (!route) setText('');
      return client.invalidateQueries();
    },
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
          send.mutate({ text });
        }}
      >
        <Field label="Что случилось и где">
          <textarea
            className={inputClass}
            rows={3}
            required
            aria-describedby="no-patient-data"
            maxLength={5000}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              // Сообщение о повторе относилось к прежнему тексту.
              if (repeated) send.reset();
            }}
          />
        </Field>
        <p id="no-patient-data" className="text-sm text-slate-700">
          Не указывайте данные пациентов: имена, телефоны, диагнозы.
        </p>
        <ErrorText error={send.error} />
        <Button type="submit" disabled={send.isPending}>
          {send.isPending ? 'Отправляем…' : 'Отправить заявку'}
        </Button>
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
                ? `Заявку с таким текстом уже приняли ${dateTime(received.request.createdAt)}. Вторая не создана.`
                : 'Она сохранена и не потеряется, даже если служба сейчас недоступна.'}
            </p>
            <button
              type="button"
              className="mt-1 min-h-6 font-medium text-teal-900 underline"
              onClick={() => onOpen(received.request.id)}
            >
              Открыть заявку
            </button>
            {repeated && (
              <Button
                variant="secondary"
                className="mt-2 w-full"
                disabled={send.isPending}
                onClick={() => send.mutate({ text, notDuplicateOf: received.request.id })}
              >
                Это другой случай, создать новую
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
