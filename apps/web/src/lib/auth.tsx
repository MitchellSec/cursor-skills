import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js';

/*
 * Supabase Auth. A chave usada aqui é a publishable (pública por definição):
 * quem protege os dados é o Row Level Security no banco.
 */
const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabase: SupabaseClient | null =
  URL_ && KEY ? createClient(URL_, KEY, { auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null;

export const cloudConfigured = supabase !== null;

interface AuthState {
  ready: boolean;
  session: Session | null;
  user: User | null;
  recovering: boolean;
  signIn(email: string, password: string): Promise<void>;
  /** Redireciona para o Google; volta para `next` (caminho interno) já com a sessão. */
  signInWithGoogle(next?: string): Promise<void>;
  signUp(email: string, password: string): Promise<{ needsConfirmation: boolean }>;
  signOut(): Promise<void>;
  sendReset(email: string): Promise<void>;
  updatePassword(password: string): Promise<void>;
  deleteAccount(): Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

/** Mensagens do Supabase em português, sem expor detalhes internos. */
export function authMessage(err: unknown): string {
  const m = (err as { message?: string })?.message ?? String(err);
  if (/invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.';
  if (/email not confirmed/i.test(m)) return 'Confirme seu e-mail pelo link que enviamos antes de entrar.';
  if (/user already registered/i.test(m)) return 'Já existe uma conta com este e-mail. Entre ou recupere a senha.';
  if (/password should be at least/i.test(m)) return 'A senha precisa ter pelo menos 8 caracteres.';
  if (/rate limit|too many/i.test(m)) return 'Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente de novo.';
  if (/same password|different from the old/i.test(m)) return 'A nova senha precisa ser diferente da atual.';
  if (/provider is not enabled|unsupported provider/i.test(m)) return 'O login com Google ainda não foi ativado no Supabase.';
  if (/failed to fetch|network/i.test(m)) return 'Sem conexão com o serviço de contas. Verifique a internet.';
  return m;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(!supabase);
  const [recovering, setRecovering] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const value = useMemo<AuthState>(() => {
    const need = () => {
      if (!supabase) throw new Error('A nuvem não está configurada nesta instalação.');
      return supabase;
    };
    return {
      ready,
      session,
      user: session?.user ?? null,
      recovering,
      async signIn(email, password) {
        const { error } = await need().auth.signInWithPassword({ email, password });
        if (error) throw new Error(authMessage(error));
      },
      async signInWithGoogle(next = '/') {
        // Só caminhos internos, para o retorno não virar redirecionamento aberto.
        const path = next.startsWith('/') && !next.startsWith('//') ? next : '/';
        const { error } = await need().auth.signInWithOAuth({
          provider: 'google',
          options: { redirectTo: `${location.origin}${path}`, queryParams: { prompt: 'select_account' } },
        });
        if (error) throw new Error(authMessage(error));
      },
      async signUp(email, password) {
        const { data, error } = await need().auth.signUp({ email, password, options: { emailRedirectTo: `${location.origin}/entrar?confirmado=1` } });
        if (error) throw new Error(authMessage(error));
        return { needsConfirmation: !data.session };
      },
      async signOut() {
        await need().auth.signOut();
      },
      async sendReset(email) {
        const { error } = await need().auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/redefinir-senha` });
        if (error) throw new Error(authMessage(error));
      },
      async updatePassword(password) {
        const { error } = await need().auth.updateUser({ password });
        if (error) throw new Error(authMessage(error));
        setRecovering(false);
      },
      async deleteAccount() {
        const sb = need();
        const uid = session?.user.id;
        if (!uid) throw new Error('Entre na conta para excluí-la.');
        // 1) Arquivos do Storage (o banco remove o resto em cascata).
        for (;;) {
          const { data, error } = await sb.storage.from('skill-blobs').list(uid, { limit: 1000 });
          if (error) throw new Error(authMessage(error));
          if (!data?.length) break;
          const { error: rmErr } = await sb.storage.from('skill-blobs').remove(data.map((o) => `${uid}/${o.name}`));
          if (rmErr) throw new Error(authMessage(rmErr));
          if (data.length < 1000) break;
        }
        // 2) Usuário e todos os dados (função restrita ao próprio usuário).
        const { error } = await sb.rpc('delete_my_account');
        if (error) throw new Error(authMessage(error));
        await sb.auth.signOut();
        localStorage.removeItem('cursor-last-sync');
      },
    };
  }, [ready, session, recovering]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth fora do AuthProvider');
  return v;
}
