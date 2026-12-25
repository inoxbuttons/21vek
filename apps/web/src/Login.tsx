import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Profile } from './api';
import { Button, ErrorText, Field, inputClass } from './ui';

export function Login() {
  const client = useQueryClient();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const enter = useMutation({
    mutationFn: () => api<Profile>('/auth/login', 'POST', { login, password }),
    onSuccess: (profile) => client.setQueryData(['me'], profile),
  });

  return (
    <main className="grid min-h-dvh place-items-center bg-slate-50 p-4 text-slate-900">
      <form
        className="w-full max-w-sm space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          enter.mutate();
        }}
      >
        <h1 className="text-2xl font-semibold">Заявки клиник</h1>
        <Field label="Логин">
          <input
            className={inputClass}
            autoComplete="username"
            autoFocus
            required
            value={login}
            onChange={(event) => setLogin(event.target.value)}
          />
        </Field>
        <Field label="Пароль">
          <input
            className={inputClass}
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        <ErrorText error={enter.error} />
        <Button type="submit" className="w-full" disabled={enter.isPending}>
          {enter.isPending ? 'Входим…' : 'Войти'}
        </Button>
      </form>
    </main>
  );
}
