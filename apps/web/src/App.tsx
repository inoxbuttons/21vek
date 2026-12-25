import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Profile } from './api';
import { Login } from './Login';
import { Button, ErrorText } from './ui';
import { Workspace } from './Workspace';

export function App() {
  const client = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Profile>('/auth/me') });
  const logout = useMutation({
    mutationFn: () => api<void>('/auth/logout', 'POST'),
    // Чужие заявки не должны остаться в памяти для следующего вошедшего.
    onSuccess: () => {
      client.clear();
      window.location.reload();
    },
  });

  if (me.isPending) return <p className="p-6 text-slate-700">Загружаем…</p>;
  if (me.error instanceof ApiError && me.error.status === 401) return <Login />;
  if (!me.data) {
    return (
      <div className="mx-auto max-w-sm space-y-3 p-6">
        <ErrorText error={me.error} />
        <Button onClick={() => void me.refetch()}>Повторить</Button>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900">
      <header className="border-b border-slate-300 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <h1 className="text-lg font-semibold">Заявки клиник</h1>
          <p className="ml-auto text-sm text-slate-700">
            {me.data.clinic ? `Администратор, ${me.data.clinic.name}` : 'Диспетчер, все клиники'}
          </p>
          <Button variant="secondary" onClick={() => logout.mutate()} disabled={logout.isPending}>
            Выйти
          </Button>
        </div>
      </header>
      <Workspace profile={me.data} />
    </div>
  );
}
