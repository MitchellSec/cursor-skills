import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, Download, LayoutGrid, List, MoreHorizontal, Search, ShieldAlert, Star, Trash2, Upload, Save, X } from 'lucide-react';
import { PageHeader } from '@/components/AppShell';
import { useImport } from '@/components/ImportDialog';
import { MatrixHeader, MatrixLegend, PlatformMatrix } from '@/components/platform';
import { SaveDialog } from '@/components/SaveDialog';
import { Badge, Button, Checkbox, ConfirmDialog, EmptyState, ErrorNote, Input, Menu, Select, Spinner, useToast } from '@/components/ui';
import { api } from '@/lib/api';
import { invalidateLibrary, usePatchSkill, usePlatforms, useSkills } from '@/lib/queries';
import type { Skill } from '@/lib/types';
import { cx, plural, relativeTime } from '@/lib/format';

type Sort = 'name' | 'recent' | 'updated';

export function Library() {
  const skills = useSkills();
  const platforms = usePlatforms();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [view, setView] = useState<'list' | 'grid'>(() => (localStorage.getItem('cursor-view') as 'list' | 'grid') ?? 'list');
  const [sort, setSort] = useState<Sort>('name');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState<Skill | null>(null);
  const [deleting, setDeleting] = useState<Skill[] | null>(null);
  const openImport = useImport();
  const patch = usePatchSkill();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();

  const category = params.get('categoria') ?? '';
  const platform = params.get('ia') ?? '';
  const status = params.get('status') ?? '';
  const risky = params.get('risco') === '1';
  const favorites = params.get('favoritas') === '1';
  const setParam = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
  };

  const all = skills.data ?? [];
  const categories = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of all) m.set(s.category ?? 'Sem categoria', (m.get(s.category ?? 'Sem categoria') ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [all]);

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return all
      .filter((s) => !t || [s.name, s.description, s.summary ?? '', s.category ?? '', s.subcategory ?? '', s.author ?? '', ...s.tags].join(' ').toLowerCase().includes(t))
      .filter((s) => !category || (s.category ?? 'Sem categoria') === category)
      .filter((s) => !platform || s.platforms.some((p) => p.platformId === platform))
      .filter((s) => !status || (status === 'installed' ? s.installations.length > 0 : status === 'not-installed' ? s.installations.length === 0 : status === 'unsaved' ? s.platforms.length === 0 : true))
      .filter((s) => !risky || s.riskLevel === 'high' || s.riskLevel === 'medium')
      .filter((s) => !favorites || s.favorite)
      .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : sort === 'recent' ? b.importedAt.localeCompare(a.importedAt) : b.updatedAt.localeCompare(a.updatedAt)));
  }, [all, q, category, platform, status, risky, favorites, sort]);

  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const allSelected = list.length > 0 && list.every((s) => selected.has(s.id));

  const duplicate = useMutation({
    mutationFn: (id: string) => api.post<Skill>(`/skills/${id}/duplicate`),
    onSuccess: (s) => {
      invalidateLibrary(qc);
      toast(`Cópia criada: ${s.name}`);
    },
  });
  const remove = useMutation({
    mutationFn: async (items: Skill[]) => {
      for (const s of items) await api.del(`/skills/${s.id}`);
    },
    onSuccess: (_d, items) => {
      invalidateLibrary(qc);
      setSelected(new Set());
      setDeleting(null);
      toast(`${items.length} Skill(s) excluída(s). Um backup foi salvo.`);
    },
  });
  const exportZip = (ids: string[]) => api.download('POST', '/skills/export', { ids }).catch((e: Error) => toast(e.message, 'danger'));

  const plist = platforms.data ?? [];
  const menuFor = (s: Skill) => [
    { label: 'Salvar para IAs…', icon: <Save />, onSelect: () => setSaving(s) },
    { label: s.favorite ? 'Remover dos favoritos' : 'Favoritar', icon: <Star />, onSelect: () => patch.mutate({ id: s.id, patch: { favorite: !s.favorite } }) },
    { label: 'Duplicar', icon: <Copy />, onSelect: () => duplicate.mutate(s.id) },
    { label: 'Exportar ZIP', icon: <Download />, onSelect: () => exportZip([s.id]) },
    'sep' as const,
    { label: 'Excluir…', icon: <Trash2 />, danger: true, onSelect: () => setDeleting([s]) },
  ];

  return (
    <>
      <PageHeader
        title="Minhas Skills"
        description={skills.data ? `${plural(all.length, 'Skill', 'Skills')} em ${plural(categories.length, 'categoria', 'categorias')}. Categorias são virtuais: nenhum arquivo é movido.` : undefined}
      />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input icon={<Search className="size-3.5" />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nome, descrição ou tag" className="w-full sm:w-72" aria-label="Buscar na biblioteca" />
        <Select value={category} onChange={(e) => setParam('categoria', e.target.value)} aria-label="Categoria" className="w-44">
          <option value="">Todas as categorias</option>
          {categories.map(([c, n]) => (
            <option key={c} value={c}>{c} ({n})</option>
          ))}
        </Select>
        <Select value={platform} onChange={(e) => setParam('ia', e.target.value)} aria-label="IA" className="w-40">
          <option value="">Todas as IAs</option>
          {plist.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </Select>
        <Select value={status} onChange={(e) => setParam('status', e.target.value)} aria-label="Status" className="w-40">
          <option value="">Qualquer status</option>
          <option value="installed">Instaladas</option>
          <option value="not-installed">Não instaladas</option>
          <option value="unsaved">Sem IA definida</option>
        </Select>
        <button type="button" onClick={() => setParam('favoritas', favorites ? '' : '1')} aria-pressed={favorites} className={cx('inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-sm', favorites ? 'border-accent bg-accent-soft text-accent-text' : 'border-border text-muted hover:text-fg')}>
          <Star className={cx('size-3.5', favorites && 'fill-current')} /> Favoritas
        </button>
        {risky && (
          <button type="button" onClick={() => setParam('risco', '')} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[color-mix(in_oklab,var(--warn)_35%,transparent)] bg-warn-soft px-2.5 text-sm text-warn">
            <ShieldAlert className="size-3.5" /> Com riscos <X className="size-3.5" aria-label="Remover filtro" />
          </button>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Ordenar" className="w-40">
            <option value="name">Nome (A–Z)</option>
            <option value="recent">Importadas recentemente</option>
            <option value="updated">Atualizadas recentemente</option>
          </Select>
          <div className="flex rounded-md border border-border p-0.5" role="group" aria-label="Visualização">
            {(['list', 'grid'] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} aria-label={v === 'list' ? 'Lista' : 'Grade'} onClick={() => { setView(v); localStorage.setItem('cursor-view', v); }} className={cx('inline-flex size-7 items-center justify-center rounded', view === v ? 'bg-hover text-fg' : 'text-muted hover:text-fg')}>
                {v === 'list' ? <List className="size-3.5" /> : <LayoutGrid className="size-3.5" />}
              </button>
            ))}
          </div>
        </div>
      </div>

      {selected.size > 0 && (
        <div className="sticky top-14 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-[color-mix(in_oklab,var(--accent)_40%,var(--border))] bg-accent-soft px-3 py-2 text-sm animate-pop">
          <span className="font-medium">{selected.size} selecionada(s)</span>
          <span className="mx-1 h-4 w-px bg-border-strong" />
          <Button size="sm" icon={<Download className="size-3.5" />} onClick={() => exportZip([...selected])}>Exportar</Button>
          <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => setDeleting(all.filter((s) => selected.has(s.id)))}>Excluir</Button>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSelected(new Set())}>Limpar seleção</Button>
        </div>
      )}

      {skills.isLoading ? (
        <div className="flex justify-center py-16"><Spinner /></div>
      ) : skills.error ? (
        <ErrorNote error={skills.error} />
      ) : all.length === 0 ? (
        <EmptyState title="Nenhuma Skill ainda" action={<Button variant="primary" onClick={() => openImport()}>Importar Skill</Button>}>
          Importe Skills do GitHub, de um repositório Git, de um ZIP, de uma pasta, de um SKILL.md, ou crie uma do zero.
        </EmptyState>
      ) : list.length === 0 ? (
        <EmptyState title="Nenhuma Skill corresponde aos filtros" action={<Button onClick={() => { setQ(''); setParams({}, { replace: true }); }}>Limpar filtros</Button>} />
      ) : view === 'list' ? (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[0.8125rem] text-muted">
                <th className="w-10 py-2 pl-4"><Checkbox checked={allSelected} indeterminate={!allSelected && list.some((s) => selected.has(s.id))} onChange={(v) => setSelected(v ? new Set(list.map((s) => s.id)) : new Set())} label="Selecionar todas" /></th>
                <th className="py-2 font-medium">Skill</th>
                <th className="py-2 font-medium">Categoria</th>
                <th className="py-2 font-medium"><span className="flex flex-col gap-0.5"><span>IAs</span><MatrixHeader platforms={plist} /></span></th>
                <th className="py-2 font-medium">Status</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {list.map((s) => (
                <tr key={s.id} onClick={() => navigate(`/skills/${s.id}`)} className={cx('cursor-pointer transition-colors hover:bg-hover', selected.has(s.id) && 'bg-[color-mix(in_oklab,var(--accent)_5%,var(--surface))]')}>
                  <td className="py-2.5 pl-4 align-top"><Checkbox checked={selected.has(s.id)} onChange={(v) => toggle(s.id, v)} label={`Selecionar ${s.name}`} className="mt-0.5" /></td>
                  <td className="max-w-[420px] py-2.5 pr-4">
                    <div className="flex items-center gap-1.5">
                      <Link to={`/skills/${s.id}`} onClick={(e) => e.stopPropagation()} className="font-medium hover:underline">{s.name}</Link>
                      {s.favorite && <Star className="size-3 fill-accent text-accent" aria-label="Favorita" />}
                      {(s.riskLevel === 'high' || s.riskLevel === 'medium') && <ShieldAlert className={cx('size-3.5', s.riskLevel === 'high' ? 'text-danger' : 'text-warn')} aria-label="Riscos sinalizados" />}
                    </div>
                    <p className="truncate text-[0.8125rem] text-muted">{s.summary ?? s.description}</p>
                  </td>
                  <td className="py-2.5 pr-4">
                    {s.category ? (
                      <span className="text-[0.8125rem]">{s.category}{s.subcategory && <span className="text-muted"> / {s.subcategory}</span>}</span>
                    ) : (
                      <span className="text-[0.8125rem] text-muted">Aguardando análise</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-4"><PlatformMatrix skill={s} platforms={plist} /></td>
                  <td className="py-2.5 pr-4 text-[0.8125rem] text-muted">
                    {s.installations.length ? `Instalada (${new Set(s.installations.map((i) => i.platformId)).size})` : s.platforms.length ? 'Salva' : 'Sem IA'}
                    <span className="block text-2xs">v{s.currentVersion} · {relativeTime(s.updatedAt)}</span>
                  </td>
                  <td className="py-2.5 pr-2"><Menu label={`Ações de ${s.name}`} trigger={<MoreHorizontal className="size-4" />} items={menuFor(s)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="border-t border-border px-4 py-2"><MatrixLegend /></div>
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((s) => (
            <li key={s.id} className={cx('group flex flex-col rounded-lg border bg-surface p-4 transition-colors hover:border-border-strong', selected.has(s.id) ? 'border-[color-mix(in_oklab,var(--accent)_45%,var(--border))]' : 'border-border')}>
              <div className="flex items-start gap-2">
                <Checkbox checked={selected.has(s.id)} onChange={(v) => toggle(s.id, v)} label={`Selecionar ${s.name}`} className="mt-1" />
                <Link to={`/skills/${s.id}`} className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 font-medium">{s.name}{s.favorite && <Star className="size-3 fill-accent text-accent" />}</span>
                  <span className="block text-[0.8125rem] text-muted">{s.category ?? 'Aguardando análise'}{s.subcategory && ` / ${s.subcategory}`}</span>
                </Link>
                <Menu label={`Ações de ${s.name}`} trigger={<MoreHorizontal className="size-4" />} items={menuFor(s)} />
              </div>
              <p className="mt-2 line-clamp-3 flex-1 text-[0.8125rem] text-muted">{s.summary ?? s.description}</p>
              {s.tags.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1">
                  {s.tags.slice(0, 4).map((t) => <Badge key={t}>{t}</Badge>)}
                </div>
              )}
              <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
                <PlatformMatrix skill={s} platforms={plist} />
                <span className="text-2xs text-muted">v{s.currentVersion}</span>
              </div>
            </li>
          ))}
        </ul>
      )}

      {saving && <SaveDialog skill={saving} open onClose={() => setSaving(null)} />}
      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting)}
        loading={remove.isPending}
        title={deleting?.length === 1 ? `Excluir ${deleting[0]!.name}?` : `Excluir ${deleting?.length ?? 0} Skills?`}
        confirmLabel="Excluir"
      >
        <p>A Skill sai da biblioteca e de todas as associações com IAs. Um ZIP com todas as versões é salvo em backups antes da exclusão.</p>
        <p className="mt-2">Skills instaladas precisam ser desinstaladas antes.</p>
        <ErrorNote error={remove.error} className="mt-3" />
      </ConfirmDialog>
    </>
  );
}
