/*
 * Cliente da API do Cursor.
 * - Servido pelo agente (ou pelo Vite com proxy): fala com o agente local.
 * - Publicado (Vercel): usa o agente se ele estiver rodando e pareado; senão, funciona sozinho no
 *   navegador (biblioteca no IndexedDB). O agente é opcional: só ele instala Skills nas pastas das IAs.
 */
const AGENT_URL = (import.meta.env.VITE_AGENT_URL as string | undefined)?.replace(/\/$/, '') ?? '';
const TOKEN_KEY = 'cursor-agent-token';

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> = {}) {
    super(message);
  }
  get code(): string | undefined {
    return this.body.code as string | undefined;
  }
}

export function agentToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}
export function setAgentToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
  modePromise = null;
}
export const isRemoteUi = AGENT_URL !== '';

export type BackendMode = 'agent' | 'browser';
let modePromise: Promise<BackendMode> | null = null;
let currentMode: BackendMode = isRemoteUi ? 'browser' : 'agent';

/** No site publicado, verifica uma vez se o agente local está acessível e pareado. */
export function resolveMode(): Promise<BackendMode> {
  if (!isRemoteUi) return Promise.resolve('agent');
  modePromise ??= (async () => {
    const ok = async (t: string) => {
      const res = await fetch(`${AGENT_URL}/api/status`, { headers: { Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(2500) });
      return res.ok;
    };
    try {
      const saved = agentToken();
      if (saved && (await ok(saved))) return (currentMode = 'agent');
      // Sem token (ou token antigo): pareia sozinho com o agente rodando neste computador.
      const res = await fetch(`${AGENT_URL}/api/pair`, { signal: AbortSignal.timeout(2500) });
      if (res.ok) {
        const { token } = (await res.json()) as { token?: string };
        if (token && (await ok(token))) {
          localStorage.setItem(TOKEN_KEY, token);
          return (currentMode = 'agent');
        }
      }
    } catch {
      /* agente desligado ou bloqueado pelo navegador */
    }
    return (currentMode = 'browser');
  })();
  return modePromise;
}
export const backendMode = () => currentMode;
/** Sem agente: verifica de novo (ele pode ter sido ligado depois que a página abriu). */
export function recheckMode(): Promise<BackendMode> {
  if (isRemoteUi && currentMode === 'browser') modePromise = null;
  return resolveMode();
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { ...extra };
  const t = agentToken();
  if (isRemoteUi && t) h.Authorization = `Bearer ${t}`;
  return h;
}

async function handle<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok) {
    let body: Record<string, unknown> = {};
    if (type.includes('json')) body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const msg = typeof body.error === 'string' ? body.error : res.status === 502 || res.status === 504 ? 'O agente local não está respondendo' : `Erro ${res.status}`;
    throw new ApiError(res.status, msg, body);
  }
  if (type.includes('json')) return (await res.json()) as T;
  return (await res.text()) as T;
}

async function browser<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { handle: local, BackendError } = await import('./browser/backend');
  try {
    return (await local(method, path, body)) as T;
  } catch (err) {
    if (err instanceof BackendError) throw new ApiError(err.status, err.message, err.body);
    throw err;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  if ((await resolveMode()) === 'browser') return browser<T>(method, path, body);
  let res: Response;
  try {
    res = await fetch(`${AGENT_URL}/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: headers(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Não foi possível conectar ao agente local. Inicie-o com "npm start".');
  }
  return handle<T>(res);
}

function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),

  async upload<T>(path: string, file: File): Promise<T> {
    if ((await resolveMode()) === 'browser') return browser<T>('POST', path, file);
    const res = await fetch(`${AGENT_URL}/api${path}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: headers({ 'Content-Type': 'application/octet-stream' }),
      body: file,
    }).catch(() => {
      throw new ApiError(0, 'Não foi possível conectar ao agente local.');
    });
    return handle<T>(res);
  },

  /** Baixa um arquivo (ZIP) e dispara o salvamento no navegador. */
  async download(method: 'GET' | 'POST', path: string, body?: unknown): Promise<void> {
    if ((await resolveMode()) === 'browser') {
      const r = await browser<{ blob: Blob; filename: string }>(method, path, body);
      return saveBlob(r.blob, r.filename);
    }
    const res = await fetch(`${AGENT_URL}/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: headers(body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) await handle(res);
    const cd = res.headers.get('content-disposition') ?? '';
    saveBlob(await res.blob(), /filename="([^"]+)"/.exec(cd)?.[1] ?? 'cursor-export.zip');
  },
};
