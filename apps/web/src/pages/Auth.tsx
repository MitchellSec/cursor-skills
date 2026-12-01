import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { BrandMark } from '@/components/AppShell';
import { Button, ErrorNote, Field, Input } from '@/components/ui';
import { cloudConfigured, useAuth } from '@/lib/auth';

function AuthLayout({ title, description, children, footer }: { title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <header className="flex h-13 items-center gap-2.5 px-5">
        <BrandMark />
        <span className="text-[0.95rem] font-semibold tracking-tight">Cursor</span>
      </header>
      <main className="flex flex-1 items-start justify-center px-5 pb-16 pt-[10vh]">
        <div className="w-full max-w-sm">
          <h1 className="text-[1.5rem] font-semibold tracking-[-0.02em]">{title}</h1>
          {description && <p className="mt-1.5 text-sm text-muted">{description}</p>}
          <div className="mt-6">{children}</div>
          {footer && <div className="mt-6 border-t border-border pt-4 text-[0.8125rem] text-muted">{footer}</div>}
        </div>
      </main>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="size-4" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

/** Entrar com Google + divisória "ou". Usado no login e no cadastro. */
function GoogleSignIn({ next, label }: { next: string; label: string }) {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await auth.signInWithGoogle(next);
      // Sucesso: o navegador sai da página rumo ao Google.
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="mb-5 space-y-3">
      <Button onClick={go} loading={busy} icon={<GoogleMark />} className="w-full">{label}</Button>
      <ErrorNote error={error} />
      <div className="flex items-center gap-3 text-2xs text-muted" role="separator">
        <span className="h-px flex-1 bg-border" />ou com e-mail<span className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}

// Contas desativadas nesta instalação: as telas de login levam direto ao app.
function NotConfigured() {
  return <Navigate to="/" replace />;
}

export function SignIn() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!cloudConfigured) return <NotConfigured />;
  if (auth.user) return <Navigate to={params.get('voltar') ?? '/'} replace />;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await auth.signIn(email.trim(), password);
      navigate(params.get('voltar') ?? '/', { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthLayout
      title="Entrar"
      description={params.get('confirmado') ? 'E-mail confirmado. Entre para sincronizar sua biblioteca.' : 'Sincronize sua biblioteca de Skills entre computadores.'}
      footer={<>Sem conta? <Link to="/cadastro" className="text-accent-text underline">Criar conta</Link> · <Link to="/" className="underline">Continuar no modo local</Link></>}
    >
      <GoogleSignIn next={params.get('voltar') ?? '/'} label="Entrar com Google" />
      <form onSubmit={submit} className="space-y-4">
        <Field label="E-mail">{(id) => <Input id={id} type="email" autoComplete="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <Field label="Senha">{(id) => <Input id={id} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        <ErrorNote error={error} />
        <Button type="submit" variant="primary" loading={busy} className="w-full">Entrar</Button>
        <Link to="/recuperar-senha" className="block text-center text-[0.8125rem] text-muted hover:text-fg">Esqueci minha senha</Link>
      </form>
    </AuthLayout>
  );
}

export function SignUp() {
  const auth = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!cloudConfigured) return <NotConfigured />;
  if (auth.user) return <Navigate to="/" replace />;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) return setError('A senha precisa ter pelo menos 8 caracteres.');
    if (password !== confirm) return setError('As senhas não conferem.');
    setBusy(true);
    try {
      const r = await auth.signUp(email.trim(), password);
      setSent(r.needsConfirmation);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (sent)
    return (
      <AuthLayout title="Confirme seu e-mail" description={<>Enviamos um link para <strong className="font-medium text-fg">{email}</strong>. Abra-o para ativar a conta.</>} footer={<Link to="/entrar" className="text-accent-text underline">Já confirmei, entrar</Link>}>
        <p className="flex items-start gap-2 text-sm text-muted"><MailCheck className="mt-0.5 size-4 shrink-0 text-ok" />Não chegou? Confira o spam. O envio gratuito tem limite de mensagens por hora.</p>
      </AuthLayout>
    );
  return (
    <AuthLayout
      title="Criar conta"
      description="Sua biblioteca fica privada: só você acessa suas Skills e configurações."
      footer={<>Já tem conta? <Link to="/entrar" className="text-accent-text underline">Entrar</Link></>}
    >
      <GoogleSignIn next="/" label="Continuar com Google" />
      <form onSubmit={submit} className="space-y-4">
        <Field label="E-mail">{(id) => <Input id={id} type="email" autoComplete="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <Field label="Senha" hint="Pelo menos 8 caracteres.">{(id) => <Input id={id} type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        <Field label="Confirmar senha">{(id) => <Input id={id} type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />}</Field>
        <ErrorNote error={error} />
        <Button type="submit" variant="primary" loading={busy} className="w-full">Criar conta</Button>
      </form>
    </AuthLayout>
  );
}

export function ForgotPassword() {
  const auth = useAuth();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!cloudConfigured) return <NotConfigured />;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await auth.sendReset(email.trim());
      setSent(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthLayout title="Recuperar senha" description={sent ? `Se houver uma conta com ${email}, enviamos um link para criar uma nova senha.` : 'Enviaremos um link para você criar uma nova senha.'} footer={<Link to="/entrar" className="text-accent-text underline">Voltar para entrar</Link>}>
      {!sent && (
        <form onSubmit={submit} className="space-y-4">
          <Field label="E-mail">{(id) => <Input id={id} type="email" autoComplete="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
          <ErrorNote error={error} />
          <Button type="submit" variant="primary" loading={busy} className="w-full">Enviar link</Button>
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPassword() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!cloudConfigured) return <NotConfigured />;
  if (auth.ready && !auth.session)
    return (
      <AuthLayout title="Link expirado" description="Abra o link mais recente enviado por e-mail ou peça outro.">
        <Link to="/recuperar-senha" className="text-sm text-accent-text underline">Pedir novo link</Link>
      </AuthLayout>
    );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 8) return setError('A senha precisa ter pelo menos 8 caracteres.');
    setBusy(true);
    setError(null);
    try {
      await auth.updatePassword(password);
      navigate('/', { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthLayout title="Nova senha" description={auth.user?.email ? `Conta ${auth.user.email}` : undefined}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nova senha" hint="Pelo menos 8 caracteres.">{(id) => <Input id={id} type="password" autoComplete="new-password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        <ErrorNote error={error} />
        <Button type="submit" variant="primary" loading={busy} className="w-full">Salvar nova senha</Button>
      </form>
    </AuthLayout>
  );
}
