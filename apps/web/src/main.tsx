import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError } from './api';
import { App } from './App';
import './index.css';

const client = new QueryClient({
  defaultOptions: {
    queries: {
      // Отказ в доступе повтором не исправить, а сбой связи можно.
      retry: (count, error) => !(error instanceof ApiError && error.status >= 400) && count < 2,
    },
  },
});

const root = document.getElementById('root');
if (!root) throw new Error('Не найден элемент #root');
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
