import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');
const BASE = `${process.env.STAND_URL ?? 'http://localhost:8180'}/api/v1`;

export interface RequestView {
  id: string;
  number: number;
  status: string;
  route: string | null;
  decidedBy: string | null;
  delivery: string;
  triage: {
    route: string;
    score: number;
    source: string;
    handoffReason: string | null;
  } | null;
}
export interface Received {
  route: string | null;
  request: RequestView;
}

/** Входит на стенд и возвращает функцию запросов с cookie этой записи. */
export async function signIn(login: string) {
  const password = process.env.SEED_PASSWORD;
  if (!password) throw new Error('Не задан SEED_PASSWORD: скопируйте .env.example в .env');
  let cookie = '';
  const call = async <T>(path: string, body?: object): Promise<{ status: number; data: T }> => {
    const response = await fetch(BASE + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      ...(body && { body: JSON.stringify(body) }),
    });
    cookie ||= response.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    const data = (await response.json()) as T;
    if (response.status >= 400) throw new Error(`${path}: ${response.status}`);
    return { status: response.status, data };
  };
  await call('/auth/login', { login, password });
  return call;
}

export async function waitForTriage(
  call: Awaited<ReturnType<typeof signIn>>,
  id: string,
): Promise<RequestView> {
  const deadline = Date.now() + 90_000;
  for (;;) {
    const { data } = await call<RequestView>(`/requests/${id}`);
    if (data.triage) return data;
    if (Date.now() > deadline) throw new Error('Разбор не завершился за 90 с');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
