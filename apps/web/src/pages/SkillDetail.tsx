import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { diffLines } from 'diff';
import { ArrowLeft, Copy, Download, ExternalLink, FileCode2, FileText, History, MoreHorizontal, RefreshCw, RotateCcw, Save, ShieldAlert, ShieldCheck, Star, Trash2 } from 'lucide-react';
import { COMPAT_LABEL, SOURCE_LABEL } from '@cursor/shared';
import { Markdown } from '@/components/Markdown';
import { AgentNotice } from '@/components/AgentNotice';
import { CompatBadge, PlatformMark, PlatformMatrix } from '@/components/platform';
import { SaveDialog } from '@/components/SaveDialog';
import { Badge, Button, ConfirmDialog, ErrorNote, Field, Input, Menu, Panel, Select, Spinner, Tabs, Textarea, useToast } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { invalidateLibrary, qk, useCompat, usePatchSkill, usePlatforms, useProjects, useSkill, useSkillFile, useVersions } from '@/lib/queries';
import type { PlatformInfo, Skill } from '@/lib/types';
import { bytes, cx, dateTime, relativeTime } from '@/lib/format';

type Tab = 'overview' | 'files' | 'platforms' | 'versions' | 'security';

export function SkillDetail() {
  const { id = '' } = useParams();
  const skill = useSkill(id);
  const platforms = usePlatforms();
  const [tab, setTab] = useState<Tab>('overview');
  const [saveOpen, setSaveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const patch = usePatchSkill();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();

  const duplicate = useMutation({
    mutationFn: () => api.post<Skill>(`/skills/${id}/duplicate`),
    onSuccess: (s) => {
      invalidateLibrary(qc);
      toast(`Cópia criada: ${s.name}`);
      navigate(`/skills/${s.id}`);
    },
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/skills/${id}`),
    onSuccess: () => {
      invalidateLibrary(qc);
      toast('Skill excluída. Um backup foi salvo.');
      navigate('/skills');
    },
  });
  const checkUpdate = useMutation({
    mutationFn: () => api.post<{ available: boolean; reason: string }>(`/skills/${id}/check-update`),
    onSuccess: (r) => toast(r.reason, r.available ? 'info' : 'ok'),
    onError: (e: Error) => toast(e.message, 'danger'),
  });
  const applyUpdate = useMutation({
    mutationFn: () => api.post<Skill>(`/skills/${id}/update`),
    onSuccess: (s) => {
      qc.setQueryData(qk.skill(id), s);
      invalidateLibrary(qc);
      checkUpdate.reset();
      toast(`Atualizada para a v${s.currentVersion}. A versão anterior continua no histórico.`);
    },
  });

  if (skill.isLoading) return <div className="flex justify-center py-20"><Spinner /></div>;
  if (skill.error || !skill.data) return <ErrorNote error={skill.error ?? 'Skill não encontrada'} />;
  const s = skill.data;
  const plist = platforms.data ?? [];

  return (
    <>
      <Link to="/skills" className="mb-3 inline-flex items-center gap-1 text-[0.8125rem] text-muted hover:text-fg">
        <ArrowLeft className="size-3.5" /> Minhas Skills
      </Link>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-3xl">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[1.625rem] font-semibold leading-tight tracking-[-0.025em]">{s.name}</h1>
            <button type="button" onClick={() => patch.mutate({ id, patch: { favorite: !s.favorite } })} aria-pressed={s.favorite} aria-label={s.favorite ? 'Remover dos favoritos' : 'Favoritar'} className="rounded p-1 text-muted hover:bg-hover hover:text-accent-text">
              <Star className={cx('size-4', s.favorite && 'fill-accent text-accent')} />
            </button>
            <Badge>v{s.currentVersion}</Badge>
            {s.version && <Badge tone="info">Versão do autor {s.version}</Badge>}
          </div>
          <p className="mt-1 text-sm text-muted">{s.summary ?? s.description}</p>
          <p className="mt-2 text-2xs text-muted">
            {SOURCE_LABEL[s.sourceType]}
            {s.author && ` · ${s.author}`} · importada {relativeTime(s.importedAt)} · atualizada {relativeTime(s.updatedAt)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <PlatformMatrix skill={s} platforms={plist} size="lg" />
          <span className="mx-1 h-8 w-px bg-border" />
          <Button variant="primary" icon={<Save className="size-3.5" />} onClick={() => setSaveOpen(true)}>Salvar Skill</Button>
          <Menu
            label="Mais ações"
            trigger={<MoreHorizontal className="size-4" />}
            items={[
              { label: 'Verificar atualização', icon: <RefreshCw />, onSelect: () => checkUpdate.mutate(), disabled: !['github', 'git', 'folder'].includes(s.sourceType) },
              { label: 'Duplicar', icon: <Copy />, onSelect: () => duplicate.mutate() },
              { label: 'Exportar original (ZIP)', icon: <Download />, onSelect: () => void api.download('POST', '/skills/export', { ids: [s.id] }) },
              'sep',
              { label: 'Excluir…', icon: <Trash2 />, danger: true, onSelect: () => setDeleteOpen(true) },
            ]}
          />
        </div>
      </div>

      {checkUpdate.data?.available && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-[color-mix(in_oklab,var(--info)_35%,var(--border))] bg-info-soft px-4 py-2.5 text-sm">
          <RefreshCw className="size-4 text-info" />
          <span className="flex-1">A origem tem uma versão nova. Aplicar cria a v{s.currentVersion + 1}; a versão atual continua no histórico.</span>
          <Button size="sm" variant="primary" onClick={() => applyUpdate.mutate()} loading={applyUpdate.isPending}>Aplicar atualização</Button>
        </div>
      )}

      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'overview', label: 'Visão geral' },
          { id: 'files', label: 'Arquivos', count: s.files.length },
          { id: 'platforms', label: 'Plataformas', count: s.platforms.length },
          { id: 'versions', label: 'Versões', count: s.currentVersion },
          { id: 'security', label: 'Segurança', count: s.risks.length || undefined },
        ]}
      />
      <div className="pt-5">
        {tab === 'overview' && <OverviewTab skill={s} />}
        {tab === 'files' && <FilesTab skill={s} />}
        {tab === 'platforms' && <PlatformsTab skill={s} platforms={plist} onSave={() => setSaveOpen(true)} />}
        {tab === 'versions' && <VersionsTab skill={s} />}
        {tab === 'security' && <SecurityTab skill={s} />}
      </div>

      <SaveDialog skill={s} open={saveOpen} onClose={() => setSaveOpen(false)} />
      <ConfirmDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} onConfirm={() => remove.mutate()} loading={remove.isPending} title={`Excluir ${s.name}?`} confirmLabel="Excluir">
        <p>Remove a Skill da biblioteca e das associações com IAs. Um ZIP com as {s.currentVersion} versão(ões) é salvo em backups.</p>
        {s.installations.length > 0 && <p className="mt-2 text-danger">Desinstale-a das {s.installations.length} plataforma(s) antes.</p>}
        <ErrorNote error={remove.error} className="mt-3" />
      </ConfirmDialog>
    </>
  );
}

/* --------------------------------- Visão geral -------------------------------- */

function OverviewTab({ skill: s }: { skill: Skill }) {
  const patch = usePatchSkill();
  const toast = useToast();
  const [form, setForm] = useState({ category: s.category ?? '', subcategory: s.subcategory ?? '', tags: s.tags.join(', '), author: s.author ?? '', license: s.license ?? '', version: s.version ?? '' });
  useEffect(() => setForm({ category: s.category ?? '', subcategory: s.subcategory ?? '', tags: s.tags.join(', '), author: s.author ?? '', license: s.license ?? '', version: s.version ?? '' }), [s]);
  const dirty = form.category !== (s.category ?? '') || form.subcategory !== (s.subcategory ?? '') || form.tags !== s.tags.join(', ') || form.author !== (s.author ?? '') || form.license !== (s.license ?? '') || form.version !== (s.version ?? '');
  const submit = () =>
    patch.mutate(
      {
        id: s.id,
        patch: {
          category: form.category.trim() || null,
          subcategory: form.subcategory.trim() || null,
          tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
          author: form.author.trim() || null,
          license: form.license.trim() || null,
          version: form.version.trim() || null,
        },
      },
      { onSuccess: () => toast('Classificação salva') },
    );
  const structure = useMemo(() => {
    const groups: Record<string, number> = {};
    for (const f of s.files) {
      const top = f.path.includes('/') ? f.path.split('/')[0]! : 'raiz';
      groups[top] = (groups[top] ?? 0) + 1;
    }
    return Object.entries(groups);
  }, [s.files]);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Panel
        title="Classificação"
        actions={
          <span className="text-2xs text-muted">
            {s.classifiedBy === 'user' ? 'Editada por você' : s.category ? 'Classificada automaticamente (versão anterior)' : 'Ainda sem categoria: preencha abaixo'}
          </span>
        }
        bodyClass="p-4"
      >
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field label="Categoria">{(id) => <Input id={id} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} list="categories" />}</Field>
          <Field label="Subcategoria">{(id) => <Input id={id} value={form.subcategory} onChange={(e) => setForm({ ...form, subcategory: e.target.value })} />}</Field>
          <div className="sm:col-span-2">
            <Field label="Tags" hint="Separadas por vírgula.">{(id) => <Input id={id} value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />}</Field>
          </div>
          <Field label="Autor">{(id) => <Input id={id} value={form.author} onChange={(e) => setForm({ ...form, author: e.target.value })} />}</Field>
          <Field label="Licença">{(id) => <Input id={id} value={form.license} onChange={(e) => setForm({ ...form, license: e.target.value })} />}</Field>
          <Field label="Versão do autor">{(id) => <Input id={id} value={form.version} onChange={(e) => setForm({ ...form, version: e.target.value })} />}</Field>
          <div className="flex items-end justify-end gap-2 sm:col-span-2">
            <ErrorNote error={patch.error} className="mr-auto" />
            <Button type="submit" variant="primary" disabled={!dirty} loading={patch.isPending}>Salvar classificação</Button>
          </div>
          <datalist id="categories">
            {['Frontend', 'Backend', 'Full Stack', 'UI/UX', 'Design', 'Banco de dados', 'Cibersegurança', 'Desenvolvimento de jogos', 'DevOps', 'Testes', 'Documentação', 'Produtividade', 'Inteligência artificial', 'Mobile', 'Automação'].map((c) => <option key={c} value={c} />)}
          </datalist>
        </form>
      </Panel>

      <div className="space-y-4">
        <Panel title="Origem" bodyClass="p-4 space-y-2.5 text-[0.8125rem]">
          <Row label="Tipo">{SOURCE_LABEL[s.sourceType]}</Row>
          {s.sourceUrl && <Row label="Endereço"><span className="break-all font-mono text-2xs">{s.sourceUrl}</span></Row>}
          {s.repository?.startsWith('https://') && (
            <Row label="Repositório">
              <a href={s.repository} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 break-all text-accent-text hover:underline">
                {s.repository.replace('https://', '')} <ExternalLink className="size-3 shrink-0" />
              </a>
            </Row>
          )}
          <Row label="Importada">{dateTime(s.importedAt)}</Row>
          <Row label="Hash"><span className="font-mono text-2xs">{s.contentHash.slice(0, 16)}</span></Row>
        </Panel>
        <Panel title="Estrutura" bodyClass="p-4 text-[0.8125rem]">
          <ul className="space-y-1">
            {structure.map(([g, n]) => (
              <li key={g} className="flex justify-between"><span className="font-mono text-2xs">{g === 'raiz' ? 'raiz' : `${g}/`}</span><span className="tabular text-muted">{n}</span></li>
            ))}
          </ul>
          {s.dependencies.length > 0 && (
            <>
              <p className="mt-3 font-medium">Dependências declaradas</p>
              <div className="mt-1.5 flex flex-wrap gap-1">{s.dependencies.map((d) => <Badge key={d}>{d}</Badge>)}</div>
              <p className="mt-2 text-2xs text-muted">O Cursor não instala dependências. Instale-as manualmente se a Skill precisar.</p>
            </>
          )}
        </Panel>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[96px_1fr] gap-2">
      <span className="text-muted">{label}</span>
      <span className="min-w-0">{children}</span>
    </div>
  );
}

/* ----------------------------------- Arquivos --------------------------------- */

function FilesTab({ skill: s }: { skill: Skill }) {
  const mdPath = s.files.find((f) => f.path.toLowerCase() === 'skill.md')?.path ?? s.files[0]?.path ?? null;
  const [path, setPath] = useState<string | null>(mdPath);
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const file = useSkillFile(s.id, path);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const qc = useQueryClient();
  const toast = useToast();
  useEffect(() => setDraft(file.data ?? ''), [file.data]);
  const entry = s.files.find((f) => f.path === path);
  const isText = !entry || entry.size < 1_500_000;
  const isMd = path?.toLowerCase().endsWith('.md') ?? false;

  const save = useMutation({
    mutationFn: () => api.put<Skill>(`/skills/${s.id}/file`, { path, content: draft, note: note.trim() || undefined }),
    onSuccess: (n) => {
      qc.setQueryData(qk.skill(s.id), n);
      invalidateLibrary(qc);
      void qc.invalidateQueries({ queryKey: ['skills', s.id, 'file'] });
      setNote('');
      setMode('preview');
      toast(n.currentVersion === s.currentVersion ? 'Nenhuma alteração' : `Salvo como v${n.currentVersion}`);
    },
  });

  const tree = useMemo(() => [...s.files].sort((a, b) => Number(b.path.toLowerCase() === 'skill.md') - Number(a.path.toLowerCase() === 'skill.md') || a.path.localeCompare(b.path)), [s.files]);
  const frontmatterOk = !path || path.toLowerCase() !== 'skill.md' || /^﻿?---\r?\n[\s\S]*?\r?\n---/.test(draft);

  return (
    <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
      <nav aria-label="Arquivos" className="rounded-lg border border-border bg-surface p-1.5 lg:self-start">
        <ul className="space-y-px">
          {tree.map((f) => (
            <li key={f.path}>
              <button type="button" onClick={() => { setPath(f.path); setMode('preview'); }} className={cx('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left', f.path === path ? 'bg-accent-soft text-fg' : 'text-muted hover:bg-hover hover:text-fg')}>
                {f.path.endsWith('.md') ? <FileText className="size-3.5 shrink-0" /> : <FileCode2 className="size-3.5 shrink-0" />}
                <span className="min-w-0 flex-1 truncate font-mono text-2xs">{f.path}</span>
                <span className="tabular text-2xs opacity-70">{bytes(f.size)}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <section className="min-w-0 rounded-lg border border-border bg-surface">
        <header className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
          <span className="font-mono text-[0.8125rem]">{path}</span>
          <div className="ml-auto flex rounded-md border border-border p-0.5" role="group" aria-label="Modo">
            {(['preview', 'edit'] as const).map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={cx('h-6 rounded px-2 text-[0.8125rem]', mode === m ? 'bg-hover text-fg' : 'text-muted hover:text-fg')}>
                {m === 'preview' ? (isMd ? 'Visualizar' : 'Ler') : 'Editar'}
              </button>
            ))}
          </div>
        </header>
        {file.isLoading ? (
          <div className="flex justify-center py-12"><Spinner /></div>
        ) : !isText ? (
          <p className="p-4 text-sm text-muted">Arquivo grande demais para o editor. Exporte a Skill para abri-lo.</p>
        ) : mode === 'preview' ? (
          <div className="max-h-[70vh] overflow-auto p-5">{isMd ? <Markdown source={file.data ?? ''} /> : <pre className="font-mono text-2xs leading-relaxed whitespace-pre-wrap">{file.data}</pre>}</div>
        ) : (
          <div className="space-y-3 p-3">
            <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={24} spellCheck={false} className="font-mono text-[0.8125rem] leading-relaxed" aria-label={`Conteúdo de ${path}`} />
            {!frontmatterOk && <p className="text-[0.8125rem] text-danger">O SKILL.md precisa começar com o frontmatter YAML (--- name / description ---).</p>}
            <div className="flex flex-wrap items-center gap-2">
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Descreva a alteração (opcional)" className="min-w-0 flex-1" maxLength={200} aria-label="Nota da versão" />
              <Button onClick={() => { setDraft(file.data ?? ''); setMode('preview'); }}>Descartar</Button>
              <Button variant="primary" onClick={() => save.mutate()} loading={save.isPending} disabled={draft === file.data || !frontmatterOk}>Salvar nova versão</Button>
            </div>
            <p className="text-2xs text-muted">Salvar cria a v{s.currentVersion + 1}. Versões anteriores ficam no histórico e as cópias por plataforma são recalculadas.</p>
            <ErrorNote error={save.error} />
          </div>
        )}
      </section>
    </div>
  );
}

/* --------------------------------- Plataformas -------------------------------- */

function PlatformsTab({ skill: s, platforms, onSave }: { skill: Skill; platforms: PlatformInfo[]; onSave: () => void }) {
  const compat = useCompat(s.id);
  const projects = useProjects();
  const qc = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState<{ platformId: string; message: string; scope: 'user' | 'project'; projectId: string | null } | null>(null);
  const [scopeFor, setScopeFor] = useState<Record<string, string>>({});

  const install = useMutation({
    mutationFn: (v: { platformId: string; scope: 'user' | 'project'; projectId: string | null; confirmOverwrite?: boolean }) => api.post<Skill>(`/skills/${s.id}/install`, v),
    onSuccess: (n, v) => {
      qc.setQueryData(qk.skill(s.id), n);
      invalidateLibrary(qc);
      setConfirm(null);
      toast(`Instalada em ${platforms.find((p) => p.id === v.platformId)?.name}`);
    },
    onError: (e, v) => {
      if (e instanceof ApiError && e.code === 'OVERWRITE_REQUIRED') setConfirm({ platformId: v.platformId, message: e.message, scope: v.scope, projectId: v.projectId });
    },
  });
  const uninstall = useMutation({
    mutationFn: (iid: string) => api.del<Skill>(`/skills/${s.id}/installations/${iid}`),
    onSuccess: (n) => {
      qc.setQueryData(qk.skill(s.id), n);
      invalidateLibrary(qc);
      toast('Desinstalada. Um backup da pasta foi salvo.');
    },
    onError: (e: Error) => toast(e.message, 'danger'),
  });

  return (
    <div className="space-y-3">
      <AgentNotice>Instalar nas pastas das IAs deste computador exige o agente local. Sem ele, use “Exportar” ou o Skill Map para baixar a Skill pronta para cada IA.</AgentNotice>
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
        {platforms.map((p) => {
          const link = s.platforms.find((x) => x.platformId === p.id);
          const inst = s.installations.filter((i) => i.platformId === p.id);
          const c = compat.data?.[p.id];
          const scopeKey = scopeFor[p.id] ?? 'user';
          return (
            <li key={p.id} className="p-4">
              <div className="flex flex-wrap items-center gap-3">
                <PlatformMark platform={p} size="lg" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{p.name}</span>
                    {link ? <CompatBadge status={link.status} /> : c ? <span className="text-2xs text-muted">Não salva · {COMPAT_LABEL[c.status]}</span> : null}
                    {link?.adaptedManifest && <Badge tone="warn">Cópia adaptada</Badge>}
                    {link && !link.adaptedManifest && link.status !== 'incompatible' && <Badge>Usa o original</Badge>}
                  </div>
                  <p className="truncate text-2xs text-muted">{p.detected ? `Detectado${p.version ? ` · v${p.version}` : ''}` : 'Não detectado neste computador'} · {p.userSkillsDir}</p>
                </div>
                {!link ? (
                  <Button size="sm" onClick={onSave}>Salvar para {p.name}</Button>
                ) : link.status !== 'incompatible' ? (
                  <div className="flex items-center gap-2">
                    <Select value={scopeKey} onChange={(e) => setScopeFor({ ...scopeFor, [p.id]: e.target.value })} aria-label="Destino da instalação" className="w-48">
                      <option value="user">Pessoal (global)</option>
                      {p.projectSkillsDir && (projects.data ?? []).map((pr) => <option key={pr.id} value={pr.id}>Projeto: {pr.name}</option>)}
                    </Select>
                    <Button
                      size="sm"
                      variant="primary"
                      loading={install.isPending && install.variables?.platformId === p.id}
                      onClick={() => install.mutate({ platformId: p.id, scope: scopeKey === 'user' ? 'user' : 'project', projectId: scopeKey === 'user' ? null : scopeKey })}
                    >
                      {inst.some((i) => (scopeKey === 'user' ? i.scope === 'user' : i.projectId === scopeKey)) ? 'Reinstalar' : 'Instalar'}
                    </Button>
                  </div>
                ) : null}
              </div>
              {link && (link.changes.length > 0 || link.issues.length > 0) && (
                <div className="mt-3 grid gap-3 pl-[3.25rem] text-[0.8125rem] sm:grid-cols-2">
                  {link.changes.length > 0 && (
                    <div>
                      <p className="font-medium">Alterações na cópia adaptada</p>
                      <ul className="mt-1 list-disc pl-4 text-muted">{link.changes.map((x) => <li key={x}>{x}</li>)}</ul>
                    </div>
                  )}
                  {link.issues.length > 0 && (
                    <div>
                      <p className="font-medium">Limitações</p>
                      <ul className="mt-1 list-disc pl-4 text-muted">{link.issues.map((x) => <li key={x}>{x}</li>)}</ul>
                    </div>
                  )}
                </div>
              )}
              {inst.length > 0 && (
                <ul className="mt-3 space-y-1.5 pl-[3.25rem]">
                  {inst.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-sunken px-3 py-2 text-[0.8125rem]">
                      <span className="size-2 rounded-[2px] bg-accent" aria-hidden />
                      <span>Instalada v{i.versionNo}{i.versionNo !== s.currentVersion && <span className="text-warn"> (atual: v{s.currentVersion})</span>}</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-2xs text-muted">{i.path}</span>
                      <span className="text-2xs text-muted">{relativeTime(i.installedAt)}</span>
                      <Button size="sm" variant="danger" onClick={() => uninstall.mutate(i.id)} loading={uninstall.isPending && uninstall.variables === i.id}>Desinstalar</Button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      <ErrorNote error={install.error && !(install.error instanceof ApiError && install.error.code === 'OVERWRITE_REQUIRED') ? install.error : null} />
      <ConfirmDialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm && install.mutate({ ...confirm, confirmOverwrite: true })}
        loading={install.isPending}
        title="Substituir pasta existente?"
        confirmLabel="Fazer backup e substituir"
      >
        {confirm?.message}
      </ConfirmDialog>
    </div>
  );
}

/* ----------------------------------- Versões ---------------------------------- */

function VersionsTab({ skill: s }: { skill: Skill }) {
  const versions = useVersions(s.id);
  const [a, setA] = useState<number | null>(null);
  const [b, setB] = useState<number | null>(null);
  const [file, setFile] = useState('SKILL.md');
  const [restoreNo, setRestoreNo] = useState<number | null>(null);
  const qc = useQueryClient();
  const toast = useToast();
  useEffect(() => {
    if (versions.data && versions.data.length > 1 && a === null) {
      setB(versions.data[0]!.versionNo);
      setA(versions.data[1]!.versionNo);
    }
  }, [versions.data, a]);
  const fa = useSkillFile(s.id, a ? file : null, a ?? undefined);
  const fb = useSkillFile(s.id, b ? file : null, b ?? undefined);
  const restore = useMutation({
    mutationFn: (no: number) => api.post<Skill>(`/skills/${s.id}/restore`, { versionNo: no }),
    onSuccess: (n) => {
      qc.setQueryData(qk.skill(s.id), n);
      invalidateLibrary(qc);
      void qc.invalidateQueries({ queryKey: qk.versions(s.id) });
      setRestoreNo(null);
      toast(`Conteúdo restaurado como v${n.currentVersion}`);
    },
  });
  const files = useMemo(() => {
    const set = new Set<string>();
    versions.data?.filter((v) => v.versionNo === a || v.versionNo === b).forEach((v) => v.files.forEach((f) => set.add(f.path)));
    return [...set].sort();
  }, [versions.data, a, b]);
  const parts = useMemo(() => (fa.data !== undefined || fb.data !== undefined ? diffLines(fa.error ? '' : (fa.data ?? ''), fb.error ? '' : (fb.data ?? '')) : []), [fa.data, fb.data, fa.error, fb.error]);

  if (versions.isLoading) return <Spinner />;
  return (
    <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
      <Panel title="Histórico" bodyClass="divide-y divide-border">
        {versions.data?.map((v) => (
          <div key={v.versionNo} className="flex items-start gap-3 px-4 py-2.5">
            <History className="mt-0.5 size-3.5 text-muted" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium">v{v.versionNo}</span>
                {v.versionNo === s.currentVersion && <Badge tone="accent">Atual</Badge>}
              </div>
              <p className="truncate text-[0.8125rem] text-muted">{v.note || 'Sem nota'}</p>
              <p className="text-2xs text-muted">{dateTime(v.createdAt)} · {v.files.length} arquivos</p>
            </div>
            {v.versionNo !== s.currentVersion && (
              <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => setRestoreNo(v.versionNo)}>Restaurar</Button>
            )}
          </div>
        ))}
      </Panel>
      <Panel
        title="Comparar versões"
        actions={
          versions.data && versions.data.length > 1 ? (
            <>
              <Select value={a ?? ''} onChange={(e) => setA(Number(e.target.value))} aria-label="Versão base" className="w-20">{versions.data.map((v) => <option key={v.versionNo} value={v.versionNo}>v{v.versionNo}</option>)}</Select>
              <span className="text-muted">→</span>
              <Select value={b ?? ''} onChange={(e) => setB(Number(e.target.value))} aria-label="Versão comparada" className="w-20">{versions.data.map((v) => <option key={v.versionNo} value={v.versionNo}>v{v.versionNo}</option>)}</Select>
              <Select value={file} onChange={(e) => setFile(e.target.value)} aria-label="Arquivo" className="w-44">{files.map((f) => <option key={f} value={f}>{f}</option>)}</Select>
            </>
          ) : undefined
        }
      >
        {versions.data && versions.data.length < 2 ? (
          <p className="p-4 text-sm text-muted">Só existe uma versão. Edite um arquivo para criar outra.</p>
        ) : (
          <pre className="max-h-[65vh] overflow-auto py-2 font-mono text-2xs leading-relaxed">
            {parts.map((p, i) => (
              <span key={i} className={cx('block whitespace-pre-wrap px-4', p.added && 'bg-ok-soft text-ok', p.removed && 'bg-danger-soft text-danger line-through decoration-danger/40')}>
                {p.value.replace(/\n$/, '').split('\n').map((l) => `${p.added ? '+ ' : p.removed ? '- ' : '  '}${l}`).join('\n')}
              </span>
            ))}
            {parts.length === 1 && !parts[0]!.added && !parts[0]!.removed && <span className="block px-4 pt-2 font-sans text-[0.8125rem] text-muted">Sem diferenças neste arquivo.</span>}
          </pre>
        )}
      </Panel>
      <ConfirmDialog open={restoreNo !== null} onClose={() => setRestoreNo(null)} onConfirm={() => restoreNo && restore.mutate(restoreNo)} loading={restore.isPending} title={`Restaurar a v${restoreNo}?`} confirmLabel="Restaurar" tone="primary">
        O conteúdo da v{restoreNo} vira uma nova versão (v{s.currentVersion + 1}). Nada é apagado do histórico. Instalações existentes não mudam até você reinstalar.
      </ConfirmDialog>
    </div>
  );
}

/* ---------------------------------- Segurança --------------------------------- */

function SecurityTab({ skill: s }: { skill: Skill }) {
  if (s.risks.length === 0)
    return (
      <div className="flex items-start gap-3 rounded-lg border border-border bg-surface p-4">
        <ShieldCheck className="size-5 text-ok" />
        <div className="text-sm">
          <p className="font-medium">Nenhum padrão suspeito encontrado</p>
          <p className="mt-0.5 text-muted">A análise é heurística e não substitui a leitura dos scripts. Nenhum script foi executado.</p>
        </div>
      </div>
    );
  return (
    <div className="space-y-3">
      <p className="max-w-[72ch] text-sm text-muted">
        Trechos que merecem leitura antes de instalar. O Cursor nunca executa scripts de Skills e trata o conteúdo como dado não confiável, inclusive na Cursor Intelligence.
      </p>
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
        {s.risks.map((r) => (
          <li key={r.rule + r.file} className="flex gap-3 p-4">
            <ShieldAlert className={cx('mt-0.5 size-4 shrink-0', r.level === 'high' ? 'text-danger' : r.level === 'medium' ? 'text-warn' : 'text-muted')} />
            <div className="min-w-0 text-sm">
              <p className="font-medium">{r.message} <Badge tone={r.level === 'high' ? 'danger' : r.level === 'medium' ? 'warn' : 'neutral'} className="ml-1">{r.level === 'high' ? 'Alto' : r.level === 'medium' ? 'Médio' : 'Baixo'}</Badge></p>
              <p className="mt-0.5 font-mono text-2xs text-muted">{r.file}{r.line ? `:${r.line}` : ''}</p>
              {r.excerpt && <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-sunken px-3 py-2 font-mono text-2xs">{r.excerpt}</pre>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
