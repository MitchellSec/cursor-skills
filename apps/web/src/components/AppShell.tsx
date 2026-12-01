import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Bell, Boxes, Cloud, Compass, FolderKanban, LayoutGrid, Library, Menu as MenuIcon, Monitor, Moon, Plus, Search, Network, Settings, Sun, X } from 'lucide-react';
import { useActivity, useSkills, useStatus } from '@/lib/queries';
import { useTheme, type ThemePref } from '@/lib/theme';
import { cx, relativeTime } from '@/lib/format';
import { cloudConfigured, useAuth } from '@/lib/auth';
import { lastSync } from '@/lib/cloudSync';
import { isRemoteUi } from '@/lib/api';
import { useMode } from '@/lib/queries';
import { Dot, Kbd } from './ui';
import { useImport } from './ImportDialog';
import { useAutoSync } from '@/lib/autoSync';

const NAV = [
  { to: '/', label: 'Visão geral', icon: LayoutGrid, end: true },
  { to: '/skills', label: 'Minhas Skills', icon: Library },
  { to: '/explorar', label: 'Explorar', icon: Compass },
  { to: '/mapa', label: 'Skill Map', icon: Network },
  { to: '/ias', label: 'Inteligências artificiais', icon: Boxes },
  { to: '/projetos', label: 'Projetos', icon: FolderKanban },
  { to: '/configuracoes', label: 'Configurações', icon: Settings },
];

export function BrandMark() {
  // 2×2 células: a mesma linguagem da matriz de plataformas.
  return (
    <svg viewBox="0 0 20 20" className="size-5" aria-hidden>
      <rect x="1" y="1" width="8" height="8" rx="2" fill="var(--accent)" />
      <rect x="11" y="1" width="8" height="8" rx="2" fill="var(--text)" />
      <rect x="1" y="11" width="8" height="8" rx="2" fill="var(--text)" />
      <rect x="11.5" y="11.5" width="7" height="7" rx="1.75" fill="none" stroke="var(--muted)" strokeWidth="1" />
    </svg>
  );
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const status = useStatus();
  const agentOk = status.isSuccess;
  const auth = useAuth();
  const synced = lastSync();
  const browserMode = useMode().data === 'browser';
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-13 items-center gap-2.5 px-4">
        <BrandMark />
        <div className="leading-tight">
          <div className="text-[0.95rem] font-semibold tracking-tight">Cursor</div>
          <div className="text-2xs text-muted">Gerenciador Universal de Skills</div>
        </div>
      </div>
      <nav className="mt-2 flex-1 space-y-px px-2" aria-label="Principal">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={onNavigate}
            className={({ isActive }) =>
              cx('flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors', isActive ? 'bg-accent-soft font-medium text-fg [&>svg]:text-accent-text' : 'text-muted hover:bg-hover hover:text-fg')
            }
          >
            <Icon className="size-4" strokeWidth={1.75} />
            {label}
          </NavLink>
        ))}
      </nav>
      <div className="space-y-px border-t border-border p-2 text-[0.8125rem]">
        <NavLink to="/configuracoes#agente" onClick={onNavigate} className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 hover:bg-hover">
          <Monitor className="size-3.5 text-muted" />
          <span className="flex-1 text-muted">Agente local</span>
          <Dot tone={browserMode ? 'neutral' : agentOk ? 'ok' : status.isLoading ? 'neutral' : 'danger'} />
          <span className="text-2xs text-muted">{browserMode ? 'Opcional' : agentOk ? 'Conectado' : status.isLoading ? '…' : 'Offline'}</span>
        </NavLink>
        {cloudConfigured && (
          <>
        <NavLink to="/configuracoes#sincronizacao" onClick={onNavigate} className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 hover:bg-hover">
          <Cloud className="size-3.5 text-muted" />
          <span className="flex-1 text-muted">Sincronização</span>
          <Dot tone={auth.user ? (synced ? 'ok' : 'warn') : 'neutral'} />
          <span className="text-2xs text-muted">{auth.user ? (synced ? relativeTime(synced.at) : 'Pendente') : 'Só local'}</span>
        </NavLink>
        <NavLink to={auth.user || !cloudConfigured ? '/configuracoes#conta' : '/entrar'} onClick={onNavigate} className="mt-1 flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-hover">
          <span className={cx('flex size-6 shrink-0 items-center justify-center rounded-full border text-2xs font-semibold', auth.user ? 'border-[color-mix(in_oklab,var(--accent)_60%,black)] bg-accent text-accent-ink' : 'border-border bg-sunken text-muted')}>
            {(auth.user?.email?.[0] ?? 'L').toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[0.8125rem]">{auth.user?.email ?? 'Modo local'}</span>
            <span className="block text-2xs text-muted">{auth.user ? 'Conta conectada' : cloudConfigured ? 'Entrar para sincronizar' : 'Sem conta conectada'}</span>
          </span>
        </NavLink>
          </>
        )}
      </div>
    </div>
  );
}

function ThemeToggle() {
  const [pref, setPref] = useTheme();
  const next: Record<ThemePref, ThemePref> = { system: 'light', light: 'dark', dark: 'system' };
  const label = { system: 'Tema: sistema', light: 'Tema: claro', dark: 'Tema: escuro' }[pref];
  const Icon = pref === 'system' ? Monitor : pref === 'light' ? Sun : Moon;
  return (
    <button type="button" onClick={() => setPref(next[pref])} aria-label={label} title={label} className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-fg">
      <Icon className="size-4" />
    </button>
  );
}

function Notifications() {
  const [open, setOpen] = useState(false);
  const activity = useActivity();
  const root = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(() => Number(localStorage.getItem('cursor-seen-activity') ?? 0));
  const latest = activity.data?.[0]?.id ?? 0;
  useEffect(() => {
    if (!open) return;
    localStorage.setItem('cursor-seen-activity', String(latest));
    setSeen(latest);
    const close = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open, latest]);
  const unread = (activity.data ?? []).filter((a) => a.id > seen).length;
  return (
    <div ref={root} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-label={`Notificações${unread ? `: ${unread} novas` : ''}`} aria-expanded={open} className="relative inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-fg">
        <Bell className="size-4" />
        {unread > 0 && <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-accent" />}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-1 w-80 rounded-lg border border-border bg-surface shadow-pop animate-pop">
          <div className="border-b border-border px-3 py-2 text-[0.8125rem] font-medium">Atividade recente</div>
          <ul className="max-h-80 overflow-y-auto py-1">
            {(activity.data ?? []).slice(0, 15).map((a) => (
              <li key={a.id} className="px-3 py-1.5 text-[0.8125rem]">
                <div className="leading-snug">{a.message}</div>
                <div className="text-2xs text-muted">{relativeTime(a.at)}</div>
              </li>
            ))}
            {activity.data?.length === 0 && <li className="px-3 py-4 text-[0.8125rem] text-muted">Nenhuma atividade ainda.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

/* ------------------------------ Paleta de comandos ----------------------------- */

interface Command {
  id: string;
  label: string;
  hint?: string;
  group: string;
  run: () => void;
}

function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const openImport = useImport();
  const skills = useSkills();
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      setQ('');
      setActive(0);
      setTimeout(() => input.current?.focus(), 0);
    }
    if (!open && d.open) d.close();
  }, [open]);

  const commands = useMemo<Command[]>(() => {
    const go = (to: string) => () => navigate(to);
    const base: Command[] = [
      { id: 'import', label: 'Importar Skill', group: 'Ações', run: () => openImport() },
      { id: 'create', label: 'Criar Skill', group: 'Ações', run: () => openImport({ source: 'manual' }) },
      { id: 'map', label: 'Abrir o Skill Map', group: 'Ações', run: go('/mapa') },
      ...NAV.map((n) => ({ id: `nav-${n.to}`, label: n.label, group: 'Ir para', run: go(n.to) })),
    ];
    const sk: Command[] = (skills.data ?? []).map((s) => ({ id: s.id, label: s.name, hint: [s.category, s.summary ?? s.description].filter(Boolean).join(' · '), group: 'Skills', run: go(`/skills/${s.id}`) }));
    return [...base, ...sk];
  }, [skills.data, navigate, openImport]);

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return commands.filter((c) => c.group !== 'Skills' || commands.indexOf(c) < 12);
    return commands
      .filter((c) => `${c.label} ${c.hint ?? ''}`.toLowerCase().includes(t))
      .sort((a, b) => Number(!a.label.toLowerCase().startsWith(t)) - Number(!b.label.toLowerCase().startsWith(t)))
      .slice(0, 30);
  }, [q, commands]);

  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  let lastGroup = '';
  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => e.target === dialog.current && onClose()}
      aria-label="Pesquisa global"
      className="mx-auto mt-[12vh] w-[calc(100vw-2rem)] max-w-xl rounded-xl border border-border bg-surface p-0 text-fg shadow-pop open:animate-pop"
    >
      {open && (
        <div>
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="size-4 text-muted" />
            <input
              ref={input}
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActive((a) => Math.min(a + 1, filtered.length - 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive((a) => Math.max(a - 1, 0));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  run(filtered[active]);
                }
              }}
              placeholder="Buscar Skills, páginas e ações…"
              role="combobox"
              aria-expanded
              aria-controls="cmd-list"
              aria-activedescendant={filtered[active] ? `cmd-${filtered[active]!.id}` : undefined}
              className="h-12 flex-1 bg-transparent text-[0.95rem] outline-none placeholder:text-muted"
            />
            <Kbd>Esc</Kbd>
          </div>
          <ul id="cmd-list" role="listbox" className="max-h-[50vh] overflow-y-auto p-1.5">
            {filtered.map((c, i) => {
              const header = c.group !== lastGroup ? c.group : null;
              lastGroup = c.group;
              return (
                <li key={c.id} role="presentation">
                  {header && <div className="px-2 pb-1 pt-2 text-2xs font-medium text-muted">{header}</div>}
                  <div
                    id={`cmd-${c.id}`}
                    role="option"
                    aria-selected={i === active}
                    onMouseMove={() => setActive(i)}
                    onClick={() => run(c)}
                    className={cx('flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm', i === active && 'bg-hover')}
                  >
                    <span className="shrink-0">{c.label}</span>
                    {c.hint && <span className="truncate text-[0.8125rem] text-muted">{c.hint}</span>}
                  </div>
                </li>
              );
            })}
            {filtered.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">Nada encontrado para “{q}”.</li>}
          </ul>
        </div>
      )}
    </dialog>
  );
}

/* ------------------------------------ Shell ----------------------------------- */

export function AppShell({ children }: { children?: ReactNode }) {
  useAutoSync();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const openImport = useImport();
  const location = useLocation();
  const status = useStatus();
  // Estado estável: uma nova verificação em andamento não apaga o "desconectado" (evita alternar telas em laço).
  const [agentDown, setAgentDown] = useState(false);
  useEffect(() => {
    if (status.isError) setAgentDown(true);
    else if (status.isSuccess) setAgentDown(false);
  }, [status.isError, status.isSuccess]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => setMobileNav(false), [location.pathname]);

  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 border-r border-border bg-surface lg:block">
        <Sidebar />
      </aside>
      {mobileNav && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileNav(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 border-r border-border bg-surface shadow-pop animate-pop">
            <button type="button" className="absolute right-2 top-3 rounded p-1.5 text-muted hover:bg-hover" aria-label="Fechar menu" onClick={() => setMobileNav(false)}>
              <X className="size-4" />
            </button>
            <Sidebar onNavigate={() => setMobileNav(false)} />
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-13 items-center gap-2 border-b border-border bg-bg/85 px-3 backdrop-blur-md sm:px-5">
          <button type="button" className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-hover lg:hidden" aria-label="Abrir menu" onClick={() => setMobileNav(true)}>
            <MenuIcon className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex h-8 w-full max-w-md items-center gap-2 rounded-md border border-border bg-surface px-2.5 text-sm text-muted transition-colors hover:border-border-strong"
          >
            <Search className="size-3.5" />
            <span className="flex-1 truncate text-left">Buscar Skills, páginas e ações…</span>
            <span className="hidden items-center gap-0.5 sm:flex">
              <Kbd>Ctrl</Kbd>
              <Kbd>K</Kbd>
            </span>
          </button>
          <div className="ml-auto flex items-center gap-1">
            <ThemeToggle />
            <Notifications />
            <button type="button" onClick={() => openImport()} className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-md border border-[color-mix(in_oklab,var(--accent)_70%,black)] bg-accent px-3 text-sm font-semibold text-accent-ink hover:brightness-[1.06]">
              <Plus className="size-4" strokeWidth={2.25} />
              <span className="hidden sm:inline">Importar Skill</span>
            </button>
          </div>
        </header>
        {agentDown && !isRemoteUi && (
          <div role="alert" className="border-b border-[color-mix(in_oklab,var(--danger)_30%,transparent)] bg-danger-soft px-5 py-2 text-sm text-danger">
            O agente local não está respondendo. Inicie-o com <code className="font-mono">npm start</code> na pasta do Cursor; a interface volta a funcionar automaticamente.
          </div>
        )}
        {location.pathname.startsWith('/mapa') ? (
          <main className="h-[calc(100dvh-3.25rem)] min-h-0 w-full flex-1">{children ?? <Outlet />}</main>
        ) : (
          <main className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-6 sm:px-6 lg:px-8">{children ?? <Outlet />}</main>
        )}
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[1.625rem] font-semibold leading-tight tracking-[-0.025em]">{title}</h1>
        {description && <p className="mt-1 max-w-[70ch] text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
