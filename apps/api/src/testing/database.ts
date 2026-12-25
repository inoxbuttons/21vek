/** Тесты работают в своей базе на том же сервере: рабочие данные стенда не затрагиваются. */
export const TEST_DATABASE = 'clinic_test';
export const TEST_PASSWORD = 'test-password';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Не задан ${name}: скопируйте .env.example в .env`);
  return value;
}

function url(user: string, password: string, database: string): string {
  const host = process.env.TEST_DB_HOST ?? '127.0.0.1:5440';
  return `postgres://${user}:${encodeURIComponent(password)}@${host}/${database}`;
}

export const adminUrl = (database: string) =>
  url('postgres', required('POSTGRES_PASSWORD'), database);

export const appUrl = () => url('app', required('APP_DB_PASSWORD'), TEST_DATABASE);
