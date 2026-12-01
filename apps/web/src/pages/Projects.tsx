import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FolderGit2, FolderPlus, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { PageHeader } from '@/components/AppShell';
import { monogram } from '@/components/platform';
import { AgentNotice } from '@/components/AgentNotice';
import { useMode } from '@/lib/queries';
import { ProfilesBar, RouterPanel } from '@/components/RouterPanel';
import { Badge, Button, Checkbox, ConfirmDialog, Dialog, EmptyState, ErrorNote, Field, Input, Panel, Spinner, Textarea, useToast } from '@/components/ui';
import { api } from '@/lib/api';
import { qk, usePlatforms, useProjects, useSkills } from '@/lib/queries';
import type { Project, Recommendation } from '@/lib/types';
import { cx } from '@/lib/format';

export function Projects() {
  const projects = useProjects();
  const [adding, setAdding] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const active = projects.data?.find((p) => p.id === activeId) ?? projects.data?.[0] ?? null;
  const browserMode = useMode().data === 'browser';
  if (browserMode)
    return (
      <>
        <PageHeader title="Projetos" description="Associe Skills a projetos do seu computador e use o Smart Skill Router." />
        <AgentNotice>Projetos leem pastas do seu computador e por isso precisam do agente local.</AgentNotice>
      </>
    );

  return (
    <>
      <PageHeader
        title="Projetos"
        description="Cadastre projetos do seu computador, associe Skills e receba recomendações para as tarefas de cada um."
        actions={<Button variant="primary" icon={<FolderPlus className="size-3.5" />} onClick={() => setAdding(true)}>Cadastrar projeto</Button>}
      />
      {projects.isLoading ? (
        <Spinner />
      ) : !projects.data?.length ? (
        <EmptyState title="Nenhum projeto cadastrado" action={<Button variant="primary" onClick={() => setAdding(true)}>Cadastrar projeto</Button>}>
          O Cursor detecta linguagens, frameworks, dependências, Git e as IAs usadas na pasta, sem executar nada.
        </EmptyState>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          <nav aria-label="Projetos" className="rounded-lg border border-border bg-surface p-1.5 lg:self-start">
            {projects.data.map((p) => (
              <button key={p.id} type="button" onClick={() => setActiveId(p.id)} className={cx('flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left', active?.id === p.id ? 'bg-accent-soft' : 'hover:bg-hover')}>
                <FolderGit2 className="mt-0.5 size-4 shrink-0 text-muted" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{p.name}</span>
                  <span className="block truncate text-2xs text-muted">{[...p.frameworks, ...p.languages].slice(0, 3).join(', ') || 'Sem linguagem detectada'} · {p.skillIds.length} Skill(s)</span>
                </span>
              </button>
            ))}
          </nav>
          {active && <ProjectDetail key={active.id} project={active} />}
        </div>
      )}
      <AddProjectDialog open={adding} onClose={() => setAdding(false)} onAdded={(p) => setActiveId(p.id)} />
    </>
  );
}

function AddProjectDialog({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: (p: Project) => void }) {
  const [path, setPath] = useState('');
  const qc = useQueryClient();
  const add = useMutation({
    mutationFn: () => api.post<Project>('/projects', { path: path.trim() }),
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: qk.projects });
      onAdded(p);
      setPath('');
      onClose();
    },
  });
  return (
    <Dialog open={open} onClose={onClose} title="Cadastrar projeto" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" onClick={() => add.mutate()} loading={add.isPending} disabled={path.trim().length < 3}>Cadastrar</Button></>}>
      <div className="space-y-3">
        <Field label="Pasta do projeto" hint="Somente leitura: os arquivos do projeto não são alterados ao cadastrar.">
          {(id) => <Input id={id} autoFocus value={path} onChange={(e) => setPath(e.target.value)} className="font-mono" placeholder="C:\Users\voce\projetos\estoque" />}
        </Field>
        <ErrorNote error={add.error} />
      </div>
    </Dialog>
  );
}

function ProjectDetail({ project: p }: { project: Project }) {
  const skills = useSkills();
  const platforms = usePlatforms();
  const qc = useQueryClient();
  const toast = useToast();
  const [linked, setLinked] = useState<Set<string>>(new Set(p.skillIds));
  const [task, setTask] = useState('');
  const [removing, setRemoving] = useState(false);
  useEffect(() => setLinked(new Set(p.skillIds)), [p.skillIds]);
  const dirty = linked.size !== p.skillIds.length || p.skillIds.some((id) => !linked.has(id));

  const saveLinks = useMutation({
    mutationFn: () => api.put<Project>(`/projects/${p.id}/skills`, { skillIds: [...linked] }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.projects });
      toast('Skills do projeto salvas');
    },
  });
  const refresh = useMutation({ mutationFn: () => api.post<Project>(`/projects/${p.id}/refresh`), onSuccess: () => void qc.invalidateQueries({ queryKey: qk.projects }) });
  const remove = useMutation({ mutationFn: () => api.del(`/projects/${p.id}`), onSuccess: () => void qc.invalidateQueries({ queryKey: qk.projects }) });
  const recommend = useMutation({ mutationFn: () => api.post<Recommendation[]>('/ai/recommend', { task, projectId: p.id }) });

  const pname = (id: string) => platforms.data?.find((x) => x.id === id)?.name ?? id;

  return (
    <div className="min-w-0 space-y-4">
      <Panel
        title={<div><h2 className="text-[0.9375rem] font-semibold">{p.name}</h2><p className="font-mono text-2xs text-muted">{p.path}</p></div>}
        actions={
          <>
            <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} onClick={() => refresh.mutate()} loading={refresh.isPending}>Detectar de novo</Button>
            <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => setRemoving(true)}>Remover</Button>
          </>
        }
        bodyClass="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-4 text-[0.8125rem]"
      >
        <Info label="Linguagens">{p.languages.join(', ') || '—'}</Info>
        <Info label="Frameworks">{p.frameworks.join(', ') || '—'}</Info>
        <Info label="Git">{p.gitRemote ? (p.gitRemote === 'local' ? 'Repositório local' : <span className="break-all font-mono text-2xs">{p.gitRemote}</span>) : 'Sem Git'}</Info>
        <Info label="IAs no projeto">{p.platforms.length ? p.platforms.map(pname).join(', ') : 'Nenhuma detectada'}</Info>
        {p.dependencies.length > 0 && (
          <div className="sm:col-span-2 xl:col-span-4">
            <p className="text-muted">Dependências ({p.dependencies.length})</p>
            <div className="mt-1 flex flex-wrap gap-1">{p.dependencies.slice(0, 24).map((d) => <Badge key={d}>{d}</Badge>)}{p.dependencies.length > 24 && <Badge>+{p.dependencies.length - 24}</Badge>}</div>
          </div>
        )}
      </Panel>

      <Panel title="Recomendar Skills para uma tarefa" bodyClass="p-4 space-y-3">
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (task.trim().length >= 3) recommend.mutate(); }}>
          <Textarea rows={2} value={task} onChange={(e) => setTask(e.target.value)} placeholder="Ex.: Crie uma interface moderna para o cadastro de produtos" aria-label="Tarefa" />
          <div className="flex items-center justify-between gap-2">
            <p className="text-2xs text-muted">Recomendação local e explicável. Não indica que a IA usará a Skill: isso só pode ser confirmado na própria ferramenta.</p>
            <Button type="submit" variant="primary" size="sm" icon={<Sparkles className="size-3.5" />} loading={recommend.isPending} disabled={task.trim().length < 3}>Recomendar</Button>
          </div>
        </form>
        {recommend.data && (recommend.data.length === 0 ? (
          <p className="text-[0.8125rem] text-muted">Nenhuma Skill da biblioteca combina com essa tarefa.</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {recommend.data.map((r) => (
              <li key={r.skillId} className="flex items-center gap-3 px-3 py-2">
                <span className="tabular w-9 text-right text-[0.8125rem] font-semibold text-accent-text">{Math.round(r.score * 100)}</span>
                <div className="min-w-0 flex-1">
                  <Link to={`/skills/${r.skillId}`} className="text-sm font-medium hover:underline">{r.name}</Link>
                  <p className="truncate text-2xs text-muted">{r.reasons.join(' · ')}</p>
                </div>
                <span className="text-2xs text-muted">{r.installedOn.length ? `Instalada: ${r.installedOn.map((x) => monogram({ id: x, name: x })).join(' ')}` : 'Não instalada'}</span>
                {!linked.has(r.skillId) && <Button size="sm" variant="ghost" onClick={() => setLinked(new Set([...linked, r.skillId]))}>Associar</Button>}
              </li>
            ))}
          </ul>
        ))}
        <ErrorNote error={recommend.error} />
      </Panel>

      <Panel title="Skills do projeto" actions={<Button size="sm" variant="primary" disabled={!dirty} loading={saveLinks.isPending} onClick={() => saveLinks.mutate()}>Salvar associações</Button>}>
        <div className="border-b border-border px-4 py-2.5"><ProfilesBar project={p} selected={linked} onApply={(ids) => setLinked(new Set(ids))} /></div>
        {!skills.data?.length ? (
          <p className="p-4 text-[0.8125rem] text-muted">A biblioteca está vazia.</p>
        ) : (
          <ul className="grid divide-y divide-border sm:grid-cols-2 sm:divide-y-0">
            {skills.data.map((s) => (
              <li key={s.id} className="flex items-center gap-3 border-border px-4 py-2 sm:border-b">
                <Checkbox checked={linked.has(s.id)} onChange={(v) => setLinked((x) => { const n = new Set(x); if (v) n.add(s.id); else n.delete(s.id); return n; })} label={`Associar ${s.name}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{s.name}</span>
                  <span className="block truncate text-2xs text-muted">{s.category ?? 'Sem categoria'}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        <ErrorNote error={saveLinks.error} className="m-4" />
      </Panel>

      <RouterPanel project={p} />

      <ConfirmDialog open={removing} onClose={() => setRemoving(false)} onConfirm={() => remove.mutate()} loading={remove.isPending} title={`Remover ${p.name} do Cursor?`} confirmLabel="Remover">
        Apenas o cadastro e as associações são removidos. A pasta do projeto e as Skills instaladas nela não são tocadas.
      </ConfirmDialog>
    </div>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-muted">{label}</p>
      <p className="mt-0.5">{children}</p>
    </div>
  );
}
