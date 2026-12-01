import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { ReactFlowProvider } from '@xyflow/react';
import { ChevronsLeft, ChevronsRight, PanelLeftOpen, PanelRightOpen, X } from 'lucide-react';
import { SkillGraph } from '@/components/skillmap/Graph';
import { applyFilters, SelectionSidebar, type Filters } from '@/components/skillmap/SelectionSidebar';
import { PackagePanel, type PackageSettings } from '@/components/skillmap/PackagePanel';
import { categoryOf, hueOf, type Collection, type MapData, type PackagePreview } from '@/components/skillmap/model';
import { Button, Checkbox, ConfirmDialog, Dialog, EmptyState, ErrorNote, Field, Input, Spinner, Textarea, useToast } from '@/components/ui';
import { useImport } from '@/components/ImportDialog';
import { api } from '@/lib/api';
import { usePlatforms } from '@/lib/queries';
import { cx } from '@/lib/format';

const PREFS_KEY = 'cursor-map-prefs';
const loadPrefs = (): PackageSettings => {
  const base: PackageSettings = { platformId: 'claude-code', format: 'zip', includeReferences: true, name: '', description: '' };
  try {
    return { ...base, ...(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<PackageSettings>), name: '', description: '' };
  } catch {
    return base;
  }
};

export function SkillMap() {
  const qc = useQueryClient();
  const toast = useToast();
  const openImport = useImport();
  const platforms = usePlatforms();
  const map = useQuery({ queryKey: ['map'], queryFn: () => api.get<MapData>('/map'), staleTime: 10_000 });
  const collections = useQuery({ queryKey: ['collections'], queryFn: () => api.get<Collection[]>('/collections') });

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filters, setFilters] = useState<Filters>({ q: '', category: '', platform: '', compat: '' });
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [settings, setSettingsState] = useState<PackageSettings>(loadPrefs);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [activeCollection, setActiveCollection] = useState<Collection | null>(null);
  const [focusIds, setFocusIds] = useState<string[] | null>(null);
  const [leftOpen, setLeftOpen] = useState(() => window.innerWidth >= 1024);
  const [rightOpen, setRightOpen] = useState(() => window.innerWidth >= 1280);
  const [fullscreen, setFullscreen] = useState(false);
  const [editing, setEditing] = useState<{ mode: 'create' | 'edit'; collection?: Collection } | null>(null);
  const [deleting, setDeleting] = useState<Collection | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const setSettings = (s: PackageSettings) => {
    setSettingsState(s);
    localStorage.setItem(PREFS_KEY, JSON.stringify({ platformId: s.platformId, format: s.format, includeReferences: s.includeReferences }));
  };

  const skills = useMemo(() => map.data?.skills ?? [], [map.data]);
  // Remove da seleção Skills que deixaram de existir (ex.: excluídas em outra aba).
  useEffect(() => {
    if (!map.data) return;
    const ids = new Set(skills.map((s) => s.id));
    setSelected((cur) => ([...cur].every((id) => ids.has(id)) ? cur : new Set([...cur].filter((id) => ids.has(id)))));
  }, [map.data, skills]);
  // Mapas grandes começam com as categorias recolhidas.
  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current || !map.data) return;
    initialized.current = true;
    if (skills.length > 150) setCollapsed(new Set(skills.map(categoryOf)));
  }, [map.data, skills]);

  const filtered = useMemo(() => applyFilters(skills, filters, settings.platformId), [skills, filters, settings.platformId]);
  const visibleIds = useMemo(() => new Set(filtered.map((s) => s.id)), [filtered]);
  const selectedSkills = useMemo(() => skills.filter((s) => selected.has(s.id)), [skills, selected]);
  const selectedKey = [...selected].sort().join(',');

  const preview = useQuery({
    queryKey: ['map-preview', selectedKey, settings.platformId, settings.format, settings.includeReferences],
    queryFn: () => api.post<PackagePreview>('/map/preview', { ids: [...selected], platformId: settings.platformId, format: settings.format, includeReferences: settings.includeReferences }),
    enabled: selected.size > 0,
    placeholderData: keepPreviousData,
  });

  const toggleSkill = useCallback((id: string) => {
    setSelected((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }, []);

  const download = useMutation({
    mutationFn: (s: PackageSettings & { ids: string[] }) => api.download('POST', '/map/export', { ids: s.ids, platformId: s.platformId, format: s.format, name: s.name || [...new Set(skills.filter((x) => s.ids.includes(x.id)).map(categoryOf))].slice(0, 2).join(' '), description: s.description, includeReferences: s.includeReferences }),
    onSuccess: () => toast('Pacote gerado. Os arquivos originais não foram alterados.'),
  });

  const saveCollection = useMutation({
    mutationFn: (v: { id?: string; name: string; description: string; useSelection: boolean }) => {
      const base = v.id ? collections.data?.find((c) => c.id === v.id) : undefined;
      const body = { name: v.name, description: v.description, skillIds: v.useSelection || !base ? [...selected] : base.skillIds, platformId: settings.platformId, format: settings.format, includeReferences: settings.includeReferences };
      return v.id ? api.put<Collection>(`/collections/${v.id}`, body) : api.post<Collection>('/collections', body);
    },
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: ['collections'] });
      setEditing(null);
      setActiveCollection(c);
      toast(`Coleção ${c.name} salva`);
    },
  });
  const duplicateCollection = useMutation({
    mutationFn: (c: Collection) => api.post<Collection>(`/collections/${c.id}/duplicate`),
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: ['collections'] });
      toast(`Cópia criada: ${c.name}`);
    },
  });
  const deleteCollection = useMutation({
    mutationFn: (c: Collection) => api.del(`/collections/${c.id}`),
    onSuccess: (_d, c) => {
      void qc.invalidateQueries({ queryKey: ['collections'] });
      if (activeCollection?.id === c.id) setActiveCollection(null);
      setDeleting(null);
      toast('Coleção excluída');
    },
  });

  const openCollection = (c: Collection) => {
    const existing = c.skillIds.filter((id) => skills.some((s) => s.id === id));
    setSelected(new Set(existing));
    setSettings({ ...settings, platformId: c.platformId, format: c.format, includeReferences: c.includeReferences, name: c.name, description: c.description });
    setActiveCollection(c);
    setCollapsed((cur) => {
      const n = new Set(cur);
      for (const s of skills) if (existing.includes(s.id)) n.delete(categoryOf(s));
      return n;
    });
    setFocusIds(existing.length ? [...existing] : null);
    if (existing.length < c.skillIds.length) toast(`${c.skillIds.length - existing.length} Skill(s) da coleção não existem mais na biblioteca`, 'info');
  };

  const toggleCollapsed = (name: string | 'all-collapse' | 'all-expand') => {
    if (name === 'all-collapse') setCollapsed(new Set(skills.map(categoryOf)));
    else if (name === 'all-expand') setCollapsed(new Set());
    else
      setCollapsed((cur) => {
        const n = new Set(cur);
        if (n.has(name)) n.delete(name);
        else n.add(name);
        return n;
      });
  };

  // A página do mapa ocupa a tela inteira: sem rolagem do documento por trás.
  useEffect(() => {
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    window.scrollTo(0, 0);
    return () => {
      document.documentElement.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    const on = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void root.current?.requestFullscreen?.();
  };

  const categorySkills = activeCategory ? skills.filter((s) => categoryOf(s) === activeCategory) : [];
  const catAll = categorySkills.length > 0 && categorySkills.every((s) => selected.has(s.id));

  if (map.isLoading) return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  if (map.error) return <div className="p-6"><ErrorNote error={map.error} /></div>;

  return (
    <div ref={root} className="flex h-full min-h-0 bg-bg">
      {/* Barra lateral de seleção */}
      <aside className={cx('shrink-0 border-r border-border bg-surface transition-[width] duration-200', leftOpen ? 'w-72' : 'w-0 overflow-hidden border-r-0')} aria-label="Seleção de Skills" aria-hidden={!leftOpen}>
        {leftOpen && (
          <div className="flex h-full w-72 flex-col">
            <div className="flex items-center justify-between border-b border-border px-3 py-2">
              <h1 className="text-[0.95rem] font-semibold">Skill Map</h1>
              <button type="button" onClick={() => setLeftOpen(false)} aria-label="Recolher barra de seleção" title="Recolher" className="rounded p-1 text-muted hover:bg-hover hover:text-fg"><ChevronsLeft className="size-4" /></button>
            </div>
            <div className="min-h-0 flex-1">
              <SelectionSidebar
                skills={skills}
                filtered={filtered}
                filters={filters}
                setFilters={setFilters}
                selected={selected}
                setSelected={setSelected}
                destination={settings.platformId}
                platforms={platforms.data ?? []}
                collections={collections.data ?? []}
                activeCollection={activeCollection?.id ?? null}
                onOpenCollection={openCollection}
                onEditCollection={(c) => setEditing({ mode: 'edit', collection: c })}
                onDuplicateCollection={(c) => duplicateCollection.mutate(c)}
                onDeleteCollection={setDeleting}
                onExportCollection={(c) => download.mutate({ ids: c.skillIds, platformId: c.platformId, format: c.format, includeReferences: c.includeReferences, name: c.name, description: c.description })}
              />
            </div>
          </div>
        )}
      </aside>

      {/* Mapa */}
      <section className="relative min-w-0 flex-1" aria-label="Mapa interativo">
        {skills.length === 0 ? (
          <div className="flex h-full items-center justify-center p-6">
            <EmptyState title="O mapa aparece quando houver Skills" action={<Button variant="primary" onClick={() => openImport()}>Importar Skill</Button>}>
              Cada Skill importada entra no mapa automaticamente, ligada à sua categoria.
            </EmptyState>
          </div>
        ) : (
          <ReactFlowProvider>
            <SkillGraph
              data={map.data!}
              visibleIds={visibleIds}
              selected={selected}
              collapsed={collapsed}
              activeCategory={activeCategory}
              onToggleSkill={toggleSkill}
              onCategoryClick={(c) => setActiveCategory((cur) => (cur === c ? null : c))}
              onToggleCollapsed={toggleCollapsed}
              fullscreen={fullscreen}
              onToggleFullscreen={toggleFullscreen}
              focusIds={focusIds}
            />
          </ReactFlowProvider>
        )}

        {!leftOpen && (
          <button type="button" onClick={() => setLeftOpen(true)} className="absolute left-3 top-14 z-10 flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-[0.8125rem] shadow-sm hover:bg-hover" aria-label="Abrir barra de seleção">
            <PanelLeftOpen className="size-4" /> Skills
          </button>
        )}
        {!rightOpen && (
          <button type="button" onClick={() => setRightOpen(true)} className="absolute bottom-[132px] right-3 z-10 flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-[0.8125rem] shadow-sm hover:bg-hover" aria-label="Abrir painel do pacote">
            <PanelRightOpen className="size-4" /> Pacote {selected.size > 0 && <span className="tabular font-semibold text-accent-text">{selected.size}</span>}
          </button>
        )}

        {activeCategory && (
          <div className="map-hue absolute left-1/2 top-3 z-20 w-80 -translate-x-1/2 rounded-lg border border-border bg-surface shadow-pop animate-pop" style={{ '--h': hueOf(activeCategory) } as CSSProperties} role="dialog" aria-label={`Categoria ${activeCategory}`}>
            <div className="flex items-center gap-2 border-b border-border px-3 py-2">
              <span className="size-2.5 rounded-full bg-[var(--cat)]" aria-hidden />
              <span className="flex-1 truncate text-sm font-semibold">{activeCategory}</span>
              <button type="button" onClick={() => setActiveCategory(null)} aria-label="Fechar" className="rounded p-0.5 text-muted hover:bg-hover hover:text-fg"><X className="size-3.5" /></button>
            </div>
            <ul className="max-h-56 overflow-y-auto p-1.5 text-[0.8125rem]">
              {categorySkills.map((s) => (
                <li key={s.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-hover">
                    <Checkbox checked={selected.has(s.id)} onChange={() => toggleSkill(s.id)} label={`Incluir ${s.name} no pacote`} />
                    <span className="truncate">{s.name}</span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="flex gap-2 border-t border-border p-2">
              <Button
                size="sm"
                variant="primary"
                className="flex-1"
                onClick={() =>
                  setSelected((cur) => {
                    const n = new Set(cur);
                    for (const s of categorySkills) {
                      if (catAll) n.delete(s.id);
                      else n.add(s.id);
                    }
                    return n;
                  })
                }
              >
                {catAll ? 'Remover todas' : `Selecionar todas (${categorySkills.length})`}
              </Button>
              <Button size="sm" onClick={() => toggleCollapsed(activeCategory)}>{collapsed.has(activeCategory) ? 'Expandir' : 'Recolher'}</Button>
            </div>
          </div>
        )}
      </section>

      {/* Painel do pacote */}
      <aside className={cx('shrink-0 border-l border-border bg-surface', rightOpen ? 'w-80' : 'hidden')} aria-label="Pacote de Skills">
        {rightOpen && (
          <div className="relative flex h-full w-80 flex-col">
            <button type="button" onClick={() => setRightOpen(false)} aria-label="Recolher painel do pacote" title="Recolher" className="absolute right-2 top-3 z-10 rounded p-1 text-muted hover:bg-hover hover:text-fg"><ChevronsRight className="size-4" /></button>
            <PackagePanel
              selectedSkills={selectedSkills}
              onRemove={toggleSkill}
              onAdd={(id) => setSelected((cur) => new Set([...cur, id]))}
              settings={settings}
              setSettings={setSettings}
              platforms={platforms.data ?? []}
              preview={selected.size ? preview.data : undefined}
              previewLoading={preview.isFetching}
              previewError={preview.error}
              onDownload={() => download.mutate({ ...settings, ids: [...selected] })}
              downloading={download.isPending}
              downloadError={download.error}
              onSaveCollection={() => setEditing({ mode: activeCollection ? 'edit' : 'create', collection: activeCollection ?? undefined })}
              activeCollectionName={activeCollection?.name ?? null}
            />
          </div>
        )}
      </aside>

      <CollectionDialog
        state={editing}
        onClose={() => setEditing(null)}
        onSave={(v) => saveCollection.mutate(v)}
        saving={saveCollection.isPending}
        error={saveCollection.error}
        selectionCount={selected.size}
        defaultName={settings.name}
      />
      <ConfirmDialog open={Boolean(deleting)} onClose={() => setDeleting(null)} onConfirm={() => deleting && deleteCollection.mutate(deleting)} loading={deleteCollection.isPending} title={`Excluir a coleção ${deleting?.name ?? ''}?`} confirmLabel="Excluir coleção">
        Só a coleção é excluída. As Skills continuam na biblioteca.
      </ConfirmDialog>
    </div>
  );
}

function CollectionDialog({
  state,
  onClose,
  onSave,
  saving,
  error,
  selectionCount,
  defaultName,
}: {
  state: { mode: 'create' | 'edit'; collection?: Collection } | null;
  onClose: () => void;
  onSave: (v: { id?: string; name: string; description: string; useSelection: boolean }) => void;
  saving: boolean;
  error: unknown;
  selectionCount: number;
  defaultName: string;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [useSelection, setUseSelection] = useState(true);
  const [asNew, setAsNew] = useState(false);
  useEffect(() => {
    if (!state) return;
    setName(state.collection?.name ?? defaultName);
    setDescription(state.collection?.description ?? '');
    setUseSelection(true);
    setAsNew(false);
  }, [state, defaultName]);
  const editing = state?.mode === 'edit' && state.collection && !asNew;
  return (
    <Dialog
      open={Boolean(state)}
      onClose={onClose}
      title={editing ? 'Editar coleção' : 'Salvar como coleção'}
      description="Uma coleção guarda as Skills, a IA de destino e as preferências de exportação."
      width="max-w-md"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={saving} disabled={!name.trim()} onClick={() => onSave({ id: editing ? state!.collection!.id : undefined, name: name.trim(), description: description.trim(), useSelection })}>
            {editing ? 'Salvar alterações' : 'Criar coleção'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Nome">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="Frontend Pack" maxLength={60} autoFocus />}</Field>
        <Field label="Descrição">{(id) => <Textarea id={id} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} />}</Field>
        {state?.mode === 'edit' && state.collection && (
          <>
            <label className="flex items-center gap-2 text-[0.8125rem]">
              <Checkbox checked={useSelection} onChange={setUseSelection} label="Usar a seleção atual" />
              Substituir as Skills pela seleção atual ({selectionCount})
            </label>
            <label className="flex items-center gap-2 text-[0.8125rem]">
              <Checkbox checked={asNew} onChange={setAsNew} label="Salvar como nova coleção" />
              Salvar como uma nova coleção
            </label>
          </>
        )}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
