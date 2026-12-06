import '~/mock/storageVersion';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import 'katex/dist/katex.min.css';
import './styles/globals.css';
import App from '@/App';
import { queryClient } from '@/lib/queryClient';
import { PrototypeBanner } from '~/components/PrototypeBanner';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
      <PrototypeBanner />
    </QueryClientProvider>
  </React.StrictMode>,
);
