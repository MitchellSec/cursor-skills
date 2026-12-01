import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Lightbulb, Unplug } from 'lucide-react';
import { api } from '@/lib/api';
import { invalidateLibrary, usePlatforms } from '@/lib/queries';
import type { Project } from '@/lib/types';
import { cx, relativeTime } from '@/lib/format';
import { Badge, Button, Checkbox, ConfirmDialog, ErrorNote, Input, Panel, Select, useToast } from './ui';
import { PlatformMark } from './platform';

type Mode = 'manual' | 'assisted' | 'automatic';
interface Change { platformId: string; kind: 'install' | 'instructions' | 'hooks' | 'skip'; target: string; description: string }
interface RouterEvent { id: number; at: string; kind: 'recommended' | 'used'; platformId: string; skillName: string | null; detail: string }
interface Profile { id: string; name: string; description: string; skillIds: string[] }

const MODES: { id: Mode; label: string; text: string }[] = [
  { id: 'manual', label: 'Manual', text: 'Você escolhe as Skills. O Cursor instala no projeto e lista no arquivo de instruções.' },
  { id: 'assisted', label: 'Assistido', text: 'Como o manual, e o Cursor sugere Skills para cada tarefa para você aprovar aqui.' },
  { id: 'automatic', label: 'Automático', text: 'No Claude Code, um hook oficial entrega as Skills recomendadas a cada pedido e registra quais foram usadas.' },
];

export function RouterPanel({ project }: { project: Project }) {
  const platforms = usePlatforms();
  const qc = useQueryClient();
  const toast = useToast();
  const cfg = useQuery({ queryKey: ['router', project.id], queryFn: () => api.get<{ mode: Mode; platformIds: string[]; appliedAt: string | null }>(`/projects/${project.id}/router`) });
  const events = useQuery({ queryKey: ['router', project.id, 'events'], queryFn: () => api.get<RouterEvent[]>(`/projects/${project.id}/router/events`), refetchInterval: 15_000 });
  const [mode, setMode] = useState<Mode>('manual');
  const [pids, setPids] = useState<Set<string>>(new Set());
  const [plan, setPlan] = useState<Change[] | null>(null);
  const [detaching, setDetaching] = useState(false);

  useEffect(() => {
    if (!cfg.data) return;
    setMode(cfg.data.mode);
    setPids(new Set(cfg.data.platformIds.length ? cfg.data.platformIds : project.platforms.length ? project.platforms : ['claude-code']));
  }, [cfg.data, project.platforms]);
  useEffect(() => setPlan(null), [mode, pids, project.skillIds]);

  const preview = useMutation({ mutationFn: () => api.post<Change[]>(`/projects/${project.id}/router/plan`, { mode, platformIds: [...pids] }), onSuccess: setPlan });
  const apply = useMutation({
    mutationFn: () => api.post<{ applied: Change[]; errors: string[] }>(`/projects/${project.id}/router/apply`, { mode, platformIds: [...pids] }),
    onSuccess: (r) => {
      setPlan(null);
      invalidateLibrary(qc);
      void qc.invalidateQueries({ queryKey: ['router', project.id] });
      toast(r.errors.length ? `Aplicado com ${r.errors.length} aviso(s): ${r.errors.join('; ')}` : 'Integração aplicada no projeto', r.errors.length ? 'info' : 'ok');
    },
  });
  const detach = useMutation({
    mutationFn: () => api.post(`/projects/${project.id}/router/detach`),
    onSuccess: () => {
      setDetaching(false);
      void qc.invalidateQueries({ queryKey: ['router', project.id] });
      toast('Bloco de instruções e hooks do Cursor removidos');
    },
  });

  const used = events.data?.filter((e) => e.kind === 'used') ?? [];
  const recommended = events.data?.filter((e) => e.kind === 'recommended') ?? [];

  return (
    <Panel
      title="Smart Skill Router"
      actions={cfg.data?.appliedAt ? <span className="text-2xs text-muted">Aplicado {relativeTime(cfg.data.appliedAt)}</span> : <span className="text-2xs text-muted">Não aplicado</span>}
      bodyClass="p-4 space-y-4"
    >
      <div role="radiogroup" aria-label="Modo" className="grid gap-2 sm:grid-cols-3">
        {MODES.map((m) => (
          <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} onClick={() => setMode(m.id)} className={cx('rounded-md border px-3 py-2.5 text-left transition-colors', mode === m.id ? 'border-accent bg-accent-soft' : 'border-border hover:bg-hover')}>
            <span className="block text-sm font-medium">{m.label}</span>
            <span className="mt-0.5 block text-2xs leading-snug text-muted">{m.text}</span>
          </button>
        ))}
      </div>

      <div>
        <p className="text-[0.8125rem] font-medium">IAs deste projeto</p>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {(platforms.data ?? []).filter((p) => p.projectSkillsDir).map((p) => (
            <label key={p.id} className={cx('flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm', pids.has(p.id) ? 'border-[color-mix(in_oklab,var(--accent)_45%,var(--border))]' : 'border-border')}>
              <Checkbox checked={pids.has(p.id)} onChange={(v) => setPids((s) => { const n = new Set(s); if (v) n.add(p.id); else n.delete(p.id); return n; })} label={p.name} />
              <PlatformMark platform={p} size="sm" />
              {p.name}
            </label>
          ))}
        </div>
        {mode === 'automatic' && !pids.has('claude-code') && <p className="mt-1.5 text-2xs text-muted">O modo automático usa hooks do Claude Code. Nas outras IAs ele funciona como o manual.</p>}
      </div>

      {plan ? (
        <div className="rounded-md border border-border">
          <p className="border-b border-border px-3 py-2 text-[0.8125rem] font-medium">Alterações que serão feitas (backup antes de cada arquivo)</p>
          <ul className="divide-y divide-border text-[0.8125rem]">
            {plan.map((c, i) => (
              <li key={i} className={cx('flex gap-2 px-3 py-1.5', c.kind === 'skip' && 'text-muted')}>
                <Badge tone={c.kind === 'hooks' ? 'accent' : c.kind === 'skip' ? 'neutral' : 'info'}>{{ install: 'Instalar', instructions: 'Instruções', hooks: 'Hooks', skip: 'Ignorado' }[c.kind]}</Badge>
                <span className="min-w-0 flex-1">{c.description}{c.target && <span className="block truncate font-mono text-2xs text-muted">{c.target}</span>}</span>
              </li>
            ))}
            {plan.length === 0 && <li className="px-3 py-2 text-muted">Nada a fazer: associe Skills ao projeto primeiro.</li>}
          </ul>
          <div className="flex justify-end gap-2 border-t border-border px-3 py-2">
            <Button size="sm" onClick={() => setPlan(null)}>Cancelar</Button>
            <Button size="sm" variant="primary" onClick={() => apply.mutate()} loading={apply.isPending} disabled={!plan.some((c) => c.kind !== 'skip')}>Aplicar</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => preview.mutate()} loading={preview.isPending} disabled={pids.size === 0}>Revisar e aplicar</Button>
          {cfg.data?.appliedAt && <Button variant="ghost" icon={<Unplug className="size-3.5" />} onClick={() => setDetaching(true)}>Remover integração</Button>}
        </div>
      )}
      <ErrorNote error={preview.error ?? apply.error} />

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className="flex items-center gap-1.5 text-[0.8125rem] font-medium"><CheckCircle2 className="size-3.5 text-ok" />Usadas (confirmado pelo hook)</p>
          {used.length === 0 ? <p className="mt-1 text-2xs text-muted">Nenhum uso registrado. Aparece aqui quando o Claude Code executa uma Skill neste projeto (modo automático).</p> : (
            <ul className="mt-1 space-y-0.5 text-[0.8125rem]">{used.slice(0, 8).map((e) => <li key={e.id} className="flex justify-between gap-2"><span className="font-mono text-2xs">{e.skillName}</span><span className="text-2xs text-muted">{relativeTime(e.at)}</span></li>)}</ul>
          )}
        </div>
        <div>
          <p className="flex items-center gap-1.5 text-[0.8125rem] font-medium"><Lightbulb className="size-3.5 text-accent-text" />Recomendadas aos pedidos</p>
          {recommended.length === 0 ? <p className="mt-1 text-2xs text-muted">Recomendação não é uso: a IA decide se a Skill serve.</p> : (
            <ul className="mt-1 space-y-0.5 text-[0.8125rem]">{recommended.slice(0, 8).map((e) => <li key={e.id} title={e.detail} className="flex justify-between gap-2"><span className="truncate font-mono text-2xs">{e.skillName}</span><span className="shrink-0 text-2xs text-muted">{relativeTime(e.at)}</span></li>)}</ul>
          )}
        </div>
      </div>

      <ConfirmDialog open={detaching} onClose={() => setDetaching(false)} onConfirm={() => detach.mutate()} loading={detach.isPending} title="Remover integração do projeto?" confirmLabel="Remover" tone="primary">
        Remove o bloco "Skills deste projeto" dos arquivos de instruções e os hooks do Cursor. O restante dos arquivos não muda e as Skills instaladas continuam até você desinstalá-las.
      </ConfirmDialog>
    </Panel>
  );
}

export function ProfilesBar({ project, selected, onApply }: { project: Project; selected: Set<string>; onApply: (ids: string[]) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const profiles = useQuery({ queryKey: ['profiles'], queryFn: () => api.get<Profile[]>('/profiles') });
  const [choice, setChoice] = useState('');
  const [name, setName] = useState('');
  const save = useMutation({
    mutationFn: (name: string) => api.post<Profile>('/profiles', { name, description: `Criado a partir de ${project.name}`, skillIds: [...selected] }),
    onSuccess: (p) => { void qc.invalidateQueries({ queryKey: ['profiles'] }); toast(`Perfil ${p.name} salvo`); },
    onError: (e: Error) => toast(e.message, 'danger'),
  });
  const del = useMutation({ mutationFn: (id: string) => api.del(`/profiles/${id}`), onSuccess: () => { setChoice(''); void qc.invalidateQueries({ queryKey: ['profiles'] }); } });
  const current = profiles.data?.find((p) => p.id === choice);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={choice} onChange={(e) => setChoice(e.target.value)} aria-label="Perfil de Skills" className="w-44">
        <option value="">Perfis de Skills…</option>
        {(profiles.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.skillIds.length})</option>)}
      </Select>
      {current && (
        <>
          <Button size="sm" onClick={() => onApply([...new Set([...selected, ...current.skillIds])])}>Adicionar ao projeto</Button>
          <Button size="sm" variant="ghost" onClick={() => del.mutate(current.id)}>Excluir perfil</Button>
        </>
      )}
      <form className="ml-auto flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) save.mutate(name.trim(), { onSuccess: () => setName('') }); }}>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome do novo perfil" aria-label="Nome do novo perfil" className="w-44" maxLength={60} />
        <Button type="submit" size="sm" disabled={selected.size === 0 || !name.trim()} loading={save.isPending}>Salvar seleção como perfil</Button>
      </form>
    </div>
  );
}
