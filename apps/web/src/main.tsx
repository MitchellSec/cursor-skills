import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Link, Navigate, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { AppShell } from './components/AppShell';
import { ImportProvider } from './components/ImportDialog';
import { EmptyState, ToastProvider } from './components/ui';
import { ApiError } from './lib/api';
import { AuthProvider } from './lib/auth';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      refetchOnWindowFocus: true,
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
});

function Root() {
  return (
    <ImportProvider>
      <AppShell />
    </ImportProvider>
  );
}

function NotFound() {
  return (
    <EmptyState title="Página não encontrada" action={<Link to="/" className="text-sm text-accent-text underline">Voltar para a visão geral</Link>}>
      O endereço não corresponde a nenhuma página do Cursor.
    </EmptyState>
  );
}

const router = createBrowserRouter([
  { path: '/entrar', lazy: () => import('./pages/Auth').then((m) => ({ Component: m.SignIn })) },
  { path: '/cadastro', lazy: () => import('./pages/Auth').then((m) => ({ Component: m.SignUp })) },
  { path: '/recuperar-senha', lazy: () => import('./pages/Auth').then((m) => ({ Component: m.ForgotPassword })) },
  { path: '/redefinir-senha', lazy: () => import('./pages/Auth').then((m) => ({ Component: m.ResetPassword })) },
  {
    element: <Root />,
    children: [
      { path: '/', lazy: () => import('./pages/Overview').then((m) => ({ Component: m.Overview })) },
      { path: '/skills', lazy: () => import('./pages/Library').then((m) => ({ Component: m.Library })) },
      { path: '/skills/:id', lazy: () => import('./pages/SkillDetail').then((m) => ({ Component: m.SkillDetail })) },
      { path: '/explorar', lazy: () => import('./pages/Explore').then((m) => ({ Component: m.Explore })) },
      { path: '/ias', lazy: () => import('./pages/Platforms').then((m) => ({ Component: m.Platforms })) },
      { path: '/ias/:pid', lazy: () => import('./pages/Platforms').then((m) => ({ Component: m.PlatformDetail })) },
      { path: '/projetos', lazy: () => import('./pages/Projects').then((m) => ({ Component: m.Projects })) },
      { path: '/mapa', lazy: () => import('./pages/SkillMap').then((m) => ({ Component: m.SkillMap })) },
      { path: '/intelligence', element: <Navigate to="/" replace /> },
      { path: '/configuracoes', lazy: () => import('./pages/Settings').then((m) => ({ Component: m.Settings })) },
      { path: '*', element: <NotFound /> },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
