import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js';

/*
 * Supabase Auth. A chave usada aqui é a publishable (pública por definição):
 * quem protege os dados é o Row Level Security no banco.
 */
const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/**
 * Lido uma vez, antes de o cliente do Supabase consumir o endereço: o link do e-mail de
 * redefinição de senha traz `type=recovery`; um link vencido traz `error_description`.
 */
const startUrl = typeof window === 'undefined' ? '' : window.location.hash + window.location.search;
export const openedFromRecoveryLink = /(^|[#&?])type=recovery(&|$)/.test(startUrl);

/** Erro que o Supabase põe no endereço quando um link do e-mail falha (vencido, já usado). Limpa o endereço. */
export function takeAuthErrorFromUrl(): string | null {
  const params = new URLSearchParams(window.location.hash.slice(1) || window.location.search);
  const description = params.get('error_description');
  if (!description) return null;
  window.history.replaceState(null, '', window.location.pathname);
  return /expired|invalid/i.test(description) ? 'Esse link expirou ou já foi usado. Peça um novo.' : 'O login não foi concluído. Tente de novo.';
}

/* "Manter conectado" (igual ao SaveSync): ligado, a sessão fica no localStorage e sobrevive ao
 * fechar o navegador; desligado, fica no sessionStorage e termina ao fechar. */
const REMEMBER_KEY = 'cursor:remember';
function safe<T>(run: () => T, fallback: T): T {
  try {
    return run();
  } catch {
    return fallback;
  }
}
export function loadRemember(): boolean {
  return safe(() => localStorage.getItem(REMEMBER_KEY) !== '0', true);
}
export function saveRemember(remember: boolean): void {
  safe(() => localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0'), undefined);
}
const sessionStore = {
  getItem: (k: string) => safe(() => localStorage.getItem(k) ?? sessionStorage.getItem(k), null),
  setItem: (k: string, v: string) =>
    safe(() => {
      const [keep, drop] = loadRemember() ? [localStorage, sessionStorage] : [sessionStorage, localStorage];
      keep.setItem(k, v);
      drop.removeItem(k);
    }, undefined),
  removeItem: (k: string) =>
    safe(() => {
      localStorage.removeItem(k);
      sessionStorage.removeItem(k);
    }, undefined),
};

/** Regra do SaveSync, mais rígida que a padrão do Supabase: 8+ caracteres, com letras e números. */
export function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'A senha precisa ter pelo menos 8 caracteres.';
  if (!/[a-zA-Z]/.test(password) || !/\d/.test(password)) return 'Use letras e números na senha.';
  return null;
}

export const supabase: SupabaseClient | null =
  URL_ && KEY
    ? createClient(URL_, KEY, {
        // Implicit (igual ao SaveSync): o link do e-mail já traz a sessão, então funciona
        // aberto em qualquer navegador ou celular, não só no que pediu a conta.
        auth: { flowType: 'implicit', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storage: sessionStore },
      })
    : null;

export const cloudConfigured = supabase !== null;

interface AuthState {
  ready: boolean;
  session: Session | null;
  user: User | null;
  recovering: boolean;
  signIn(email: string, password: string): Promise<void>;
  signUp(email: string, password: string): Promise<{ needsConfirmation: boolean }>;
  signOut(): Promise<void>;
  sendReset(email: string): Promise<void>;
  updatePassword(password: string): Promise<void>;
  deleteAccount(): Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

/** Mensagens do Supabase em português, sem expor detalhes internos. */
export function authMessage(err: unknown): string {
  const e = err as { message?: string; code?: string; status?: number };
  const m = e?.message ?? String(err);
  const code = e?.code ?? '';
  if (code === 'over_email_send_rate_limit' || /email rate limit/i.test(m)) return 'O limite de e-mails por hora do serviço gratuito foi atingido. Aguarde um pouco e tente de novo.';
  if (e?.status === 429 || code.includes('rate_limit') || /rate limit|too many/i.test(m)) return 'Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente de novo.';
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.';
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(m)) return 'Confirme seu e-mail pelo link que enviamos antes de entrar.';
  if (code === 'user_already_exists' || code === 'email_exists' || /already registered/i.test(m)) return 'Já existe uma conta com este e-mail. Entre ou recupere a senha.';
  if (code === 'email_address_invalid' || /email address .* invalid/i.test(m)) return 'Este endereço de e-mail não é aceito. Confira se está certo.';
  if (/error sending confirmation email|error sending .*email/i.test(m)) return 'Não foi possível enviar o e-mail de confirmação agora. Tente de novo em alguns minutos.';
  if (code === 'weak_password' || /password should be at least/i.test(m)) return 'Essa senha não foi aceita. Use pelo menos 8 caracteres, com letras e números.';
  if (/same password|different from the old/i.test(m)) return 'A nova senha precisa ser diferente da atual.';

  if (/failed to fetch|network/i.test(m)) return 'Não foi possível falar com o servidor de contas. Verifique a internet e tente de novo.';
  return m;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(!supabase);
  const [recovering, setRecovering] = useState(openedFromRecoveryLink);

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
      async signUp(email, password) {
        const { data, error } = await need().auth.signUp({ email, password, options: { emailRedirectTo: `${location.origin}/entrar?confirmado=1` } });
        if (error) throw new Error(authMessage(error));
        // O Supabase esconde "já cadastrado" para não revelar contas: devolve um usuário sem identidades.
        if (data.user && data.user.identities?.length === 0) throw new Error(authMessage({ code: 'user_already_exists' }));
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
