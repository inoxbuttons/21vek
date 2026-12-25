import type { ComponentProps, ReactNode } from 'react';

export function Button({
  variant = 'primary',
  className = '',
  ...props
}: ComponentProps<'button'> & { variant?: 'primary' | 'secondary' }) {
  const look =
    variant === 'primary'
      ? 'bg-teal-800 text-white hover:bg-teal-900'
      : 'border border-slate-400 bg-white text-slate-800 hover:bg-slate-100';
  return (
    <button
      type="button"
      className={`min-h-10 rounded-md px-4 py-2 text-sm font-medium disabled:opacity-60 ${look} ${className}`}
      {...props}
    />
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-sm font-medium text-slate-700">
      {label}
      <span className="mt-1 block font-normal">{children}</span>
    </label>
  );
}

export const inputClass =
  'w-full rounded-md border border-slate-400 bg-white px-3 py-2 text-base text-slate-900';

const TONES = {
  neutral: 'bg-slate-200 text-slate-800',
  good: 'bg-emerald-100 text-emerald-900',
  wait: 'bg-amber-100 text-amber-950',
  bad: 'bg-red-100 text-red-900',
};
export type Tone = keyof typeof TONES;

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${TONES[tone]}`}>
      {children}
    </span>
  );
}

export function ErrorText({ error }: { error: Error | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-900">
      {error.message}
    </p>
  );
}

export const dateTime = (value: string) =>
  new Date(value).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'medium' });
