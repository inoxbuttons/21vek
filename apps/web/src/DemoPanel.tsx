import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type QueueMode } from './api';
import { QUEUE_MODES } from './labels';
import { ErrorText, Field, inputClass } from './ui';

/** Видна только при DEMO_MODE=true: иначе API отвечает 404. */
export function DemoPanel() {
  const client = useQueryClient();
  const mode = useQuery({
    queryKey: ['queue-mode'],
    queryFn: () => api<{ mode: QueueMode }>('/demo/queue-mode'),
  });
  const change = useMutation({
    mutationFn: (value: QueueMode) =>
      api<{ mode: QueueMode }>('/demo/queue-mode', 'PUT', { mode: value }),
    onSuccess: (value) => client.setQueryData(['queue-mode'], value),
  });
  if (!mode.data) return null;

  return (
    <section className="rounded-lg border border-dashed border-slate-400 p-4">
      <h2 className="font-semibold">Демонстрация отказа</h2>
      <div className="mt-2 space-y-2">
        <Field label="Состояние очереди службы">
          <select
            className={inputClass}
            value={mode.data.mode}
            disabled={change.isPending}
            onChange={(event) => change.mutate(event.target.value as QueueMode)}
          >
            {Object.entries(QUEUE_MODES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <ErrorText error={change.error} />
      </div>
    </section>
  );
}
