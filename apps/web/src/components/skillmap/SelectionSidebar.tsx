import { useMemo, useState, type CSSProperties } from 'react';
import { Copy, Download, FolderOpen, Pencil, Search, Trash2 } from 'lucide-react';
import { COMPAT_LABEL, type CompatStatus } from '@cursor/shared';
import type { PlatformInfo } from '@/lib/types';
import { cx, plural, relativeTime } from '@/lib/format';
import { Checkbox, EmptyState, Input, Select, Switch } from '../ui';
import { categoryOf, hueOf, iconOf, PLATFORM_SHORT, type Collection, type MapSkill } from './model';

export interface Filters {
  q: string;
  category: string;
  platform: string; // salvas para esta IA
  compat: '' | CompatStatus;
}

const COMPAT_TONE: Record<CompatStatus, string> = {
  compatible: 'text-ok',
  'needs-adaptation': 'text-warn',
  partial: 'text-warn',
  incompatible: 'text-danger',
  unverified: 'text-muted',
};

export function applyFilters(skills: MapSkill[], f: Filters, destination: string): MapSkill[] {
  const q = f.q.trim().toLowerCase();
  return skills.filter(
    (s) =>
      (!q || [s.name, s.description, s.summary ?? '', categoryOf(s), s.subcategory ?? '', ...s.tags].join(' ').toLowerCase().includes(q)) &&
      (!f.category || categoryOf(s) === f.category) &&
      (!f.platform || s.platforms.some((p) => p.platformId === f.platform)) &&
      (!f.compat || s.compat[destination] === f.compat),
  );
}

export function SelectionSidebar({
  skills,
  filtered,
  filters,
  setFilters,
  selected,
  setSelected,
  destination,
  platforms,
  collections,
  activeCollection,
  onOpenCollection,
  onEditCollection,
  onDuplicateCollection,
  onDeleteCollection,
  onExportCollection,
}: {
  skills: MapSkill[];
  filtered: MapSkill[];
  filters: Filters;
  setFilters: (f: Filters) => void;
  selected: Set<string>;
  setSelected: (s: Set<string>) => void;
  destination: string;
  platforms: PlatformInfo[];
  collections: Collection[];
  activeCollection: string | null;
  onOpenCollection: (c: Collection) => void;
  onEditCollection: (c: Collection) => void;
  onDuplicateCollection: (c: Collection) => void;
  onDeleteCollection: (c: Collection) => void;
  onExportCollection: (c: Collection) => void;
}) {
  const [tab, setTab] = useState<'skills' | 'collections'>('skills');
  const [grouped, setGrouped] = useState(true);
  const categories = useMemo(() => [...new Set(skills.map(categoryOf))].sort((a, b) => a.localeCompare(b)), [skills]);
  const groups = useMemo(() => {
    const m = new Map<string, MapSkill[]>();
    for (const s of filtered) m.set(categoryOf(s), [...(m.get(categoryOf(s)) ?? []), s]);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [filtered]);

  const toggle = (ids: string[], on: boolean) => {
    const n = new Set(selected);
    for (const id of ids) {
      if (on) n.add(id);
      else n.delete(id);
    }
    setSelected(n);
  };
  const allVisibleSelected = filtered.length > 0 && filtered.every((s) => selected.has(s.id));

  const row = (s: MapSkill) => {
    const c = categoryOf(s);
    const Icon = iconOf(c);
    const status = s.compat[destination] ?? 'unverified';
    return (
      <li key={s.id} style={{ contentVisibility: 'auto', containIntrinsicSize: '0 52px' } as CSSProperties}>
        <label className={cx('map-hue flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-2 hover:bg-hover', selected.has(s.id) && 'bg-accent-soft')} style={{ '--h': hueOf(c) } as CSSProperties}>
          <Checkbox checked={selected.has(s.id)} onChange={(v) => toggle([s.id], v)} label={`Selecionar ${s.name}`} className="mt-1" />
          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-[var(--cat-soft)] text-[var(--cat)]">
            <Icon className="size-3.5" strokeWidth={1.75} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[0.8125rem] font-medium">{s.name}</span>
            <span className="block truncate text-2xs text-muted">{s.summary ?? s.description ?? c}</span>
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-2xs">
              {!grouped && <span className="text-muted">{c}</span>}
              <span className={COMPAT_TONE[status]} title={`${PLATFORM_SHORT[destination] ?? destination}: ${COMPAT_LABEL[status]}`}>{COMPAT_LABEL[status]}</span>
              {s.platforms.length > 0 && <span className="text-muted">Salva: {s.platforms.map((p) => PLATFORM_SHORT[p.platformId] ?? p.platformId).join(', ')}</span>}
            </span>
          </span>
        </label>
      </li>
    );
  };

  return (
    <div className="flex h-full flex-col">
      <div role="tablist" className="grid grid-cols-2 gap-1 border-b border-border p-2">
        {(['skills', 'collections'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cx('h-8 rounded-md text-sm', tab === t ? 'bg-accent-soft font-medium text-fg' : 'text-muted hover:bg-hover hover:text-fg')}>
            {t === 'skills' ? 'Skills' : `Coleções${collections.length ? ` (${collections.length})` : ''}`}
          </button>
        ))}
      </div>

      {tab === 'skills' ? (
        <>
          <div className="space-y-2 border-b border-border p-3">
            <Input icon={<Search className="size-3.5" />} value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} placeholder="Buscar Skill" aria-label="Buscar Skill" />
            <Select value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })} aria-label="Filtrar por categoria">
              <option value="">Todas as categorias</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
            <div className="grid grid-cols-2 gap-2">
              <Select value={filters.platform} onChange={(e) => setFilters({ ...filters, platform: e.target.value })} aria-label="Filtrar por IA">
                <option value="">Todas as IAs</option>
                {platforms.map((p) => <option key={p.id} value={p.id}>Salvas: {PLATFORM_SHORT[p.id] ?? p.name}</option>)}
              </Select>
              <Select value={filters.compat} onChange={(e) => setFilters({ ...filters, compat: e.target.value as Filters['compat'] })} aria-label="Filtrar por compatibilidade">
                <option value="">Compatibilidade</option>
                <option value="compatible">Compatíveis</option>
                <option value="needs-adaptation">Com adaptação</option>
                <option value="partial">Parciais</option>
                <option value="incompatible">Incompatíveis</option>
              </Select>
            </div>
            <label className="flex items-center justify-between gap-2 pt-1 text-[0.8125rem] text-muted">
              Agrupar por categoria
              <Switch checked={grouped} onChange={setGrouped} label="Agrupar por categoria" />
            </label>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {skills.length === 0 ? (
              <div className="p-2"><EmptyState title="Nenhuma Skill na biblioteca">Importe Skills para vê-las no mapa.</EmptyState></div>
            ) : filtered.length === 0 ? (
              <p className="p-3 text-[0.8125rem] text-muted">Nenhuma Skill corresponde aos filtros. Suas seleções continuam guardadas.</p>
            ) : grouped ? (
              groups.map(([cat, list]) => {
                const all = list.every((s) => selected.has(s.id));
                const some = list.some((s) => selected.has(s.id));
                return (
                  <section key={cat} className="mb-1">
                    <label className="map-hue sticky top-0 z-10 flex cursor-pointer items-center gap-2 bg-surface px-2 py-1.5 text-2xs font-semibold text-muted" style={{ '--h': hueOf(cat) } as CSSProperties}>
                      <Checkbox checked={all} indeterminate={!all && some} onChange={(v) => toggle(list.map((s) => s.id), v)} label={`Selecionar todas de ${cat}`} />
                      <span className="size-2 rounded-full bg-[var(--cat)]" aria-hidden />
                      <span className="flex-1 truncate">{cat}</span>
                      <span className="tabular">{list.filter((s) => selected.has(s.id)).length}/{list.length}</span>
                    </label>
                    <ul>{list.map(row)}</ul>
                  </section>
                );
              })
            ) : (
              <ul>{filtered.map(row)}</ul>
            )}
          </div>

          <div className="flex items-center gap-2 border-t border-border px-3 py-2 text-[0.8125rem]">
            <Checkbox checked={allVisibleSelected} indeterminate={!allVisibleSelected && filtered.some((s) => selected.has(s.id))} onChange={(v) => toggle(filtered.map((s) => s.id), v)} label="Selecionar todas as visíveis" />
            <span className="flex-1 text-muted">Selecionar visíveis · <strong className="tabular font-semibold text-fg">{selected.size}</strong> no pacote</span>
            <button type="button" onClick={() => setSelected(new Set())} disabled={!selected.size} className="font-medium text-accent-text hover:underline disabled:opacity-40">Limpar</button>
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {collections.length === 0 ? (
            <p className="p-2 text-[0.8125rem] text-muted">Nenhuma coleção ainda. Selecione Skills e use “Salvar como coleção” no painel do pacote.</p>
          ) : (
            <ul className="space-y-1.5">
              {collections.map((c) => (
                <li key={c.id} className={cx('rounded-md border p-2.5', activeCollection === c.id ? 'border-accent bg-accent-soft' : 'border-border')}>
                  <button type="button" onClick={() => onOpenCollection(c)} className="block w-full text-left">
                    <span className="block text-sm font-medium">{c.name}</span>
                    {c.description && <span className="block truncate text-2xs text-muted">{c.description}</span>}
                    <span className="block text-2xs text-muted">
                      {plural(c.skillIds.length, 'Skill', 'Skills')} · {PLATFORM_SHORT[c.platformId] ?? c.platformId} · .{c.format} · atualizada {relativeTime(c.updatedAt)}
                    </span>
                  </button>
                  <div className="mt-1.5 flex gap-0.5">
                    {[
                      { label: 'Abrir no mapa', icon: FolderOpen, run: () => onOpenCollection(c) },
                      { label: 'Editar', icon: Pencil, run: () => onEditCollection(c) },
                      { label: 'Duplicar', icon: Copy, run: () => onDuplicateCollection(c) },
                      { label: 'Exportar', icon: Download, run: () => onExportCollection(c) },
                      { label: 'Excluir', icon: Trash2, run: () => onDeleteCollection(c) },
                    ].map((a) => (
                      <button key={a.label} type="button" onClick={a.run} title={a.label} aria-label={`${a.label} ${c.name}`} className={cx('flex size-7 items-center justify-center rounded text-muted hover:bg-hover', a.label === 'Excluir' ? 'hover:text-danger' : 'hover:text-fg')}>
                        <a.icon className="size-3.5" />
                      </button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
