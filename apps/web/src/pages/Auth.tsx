import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { BrandMark } from '@/components/AppShell';
import { Button, ErrorNote, Field, Input } from '@/components/ui';
import { cloudConfigured, takeAuthErrorFromUrl, useAuth } from '@/lib/auth';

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
  const [error, setError] = useState<string | null>(() => takeAuthErrorFromUrl());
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
