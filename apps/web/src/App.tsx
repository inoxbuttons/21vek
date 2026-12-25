import { useEffect, useState } from 'react';

type ApiState = 'checking' | 'ready' | 'unavailable';

const labels: Record<ApiState, string> = {
  checking: 'Проверяем связь с сервером…',
  ready: 'Сервер работает',
  unavailable: 'Сервер недоступен',
};

export function App() {
  const [state, setState] = useState<ApiState>('checking');

  useEffect(() => {
    fetch('/api/v1/health/ready')
      .then((response) => setState(response.ok ? 'ready' : 'unavailable'))
      .catch(() => setState('unavailable'));
  }, []);

  return (
    <main className="grid min-h-dvh place-items-center bg-slate-50 p-6 text-slate-900">
      <div className="text-center">
        <h1 className="text-3xl font-semibold tracking-tight">Заявки клиник</h1>
        <p role="status" className="mt-3 text-slate-600">
          {labels[state]}
        </p>
      </div>
    </main>
  );
}
