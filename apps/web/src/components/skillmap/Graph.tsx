import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  Background,
  BackgroundVariant,
  Handle,
  MiniMap,
  NodeToolbar,
  Panel,
  Position,
  ReactFlow,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force';
import { ChevronsDownUp, ChevronsUpDown, Crosshair, Expand, LayoutDashboard, Maximize, Minimize, Minus, Plus, Search, X } from 'lucide-react';
import { cx } from '@/lib/format';
import { categoryOf, hueOf, iconOf, type MapData, type MapSkill } from './model';

/* --------------------------------- Tipos --------------------------------- */

type CenterData = { kind: 'center'; total: number; selected: number };
type CategoryData = { kind: 'category'; name: string; count: number; selected: number; collapsed: boolean; dim: boolean; active: boolean };
type SkillData = { kind: 'skill'; skill: MapSkill; category: string; selected: boolean; dim: boolean; hovered: boolean; match: boolean };
type MapNode = Node<CenterData | CategoryData | SkillData>;

const POS_KEY = 'cursor-map-positions';
const loadPositions = (): Record<string, { x: number; y: number }> => {
  try {
    return JSON.parse(localStorage.getItem(POS_KEY) ?? '{}') as Record<string, { x: number; y: number }>;
  } catch {
    return {};
  }
};
const savePositions = (p: Record<string, { x: number; y: number }>) => localStorage.setItem(POS_KEY, JSON.stringify(p));

/* ---------------------------------- Nós ---------------------------------- */

const CenterHandles = () => (
  <>
    <Handle type="target" position={Position.Top} isConnectable={false} />
    <Handle type="source" position={Position.Bottom} isConnectable={false} />
  </>
);

const CenterNode = memo(function CenterNode({ data }: NodeProps<Node<CenterData>>) {
  return (
    <div className="relative flex size-[84px] flex-col items-center justify-center rounded-full border-2 border-accent bg-surface text-center shadow-pop">
      <CenterHandles />
      <span className="text-[0.95rem] font-semibold leading-none tracking-tight">Cursor</span>
      <span className="mt-1 text-[0.625rem] text-muted">{data.selected ? `${data.selected}/${data.total}` : `${data.total} Skills`}</span>
    </div>
  );
});

const CategoryNode = memo(function CategoryNode({ data }: NodeProps<Node<CategoryData>>) {
  const Icon = iconOf(data.name);
  return (
    <div className={cx('map-hue flex flex-col items-center', data.dim && 'opacity-25')} style={{ '--h': hueOf(data.name) } as CSSProperties}>
      <div
        className={cx(
          'relative flex size-14 items-center justify-center rounded-full border-2 bg-[var(--cat-soft)] text-[var(--cat)] transition-colors',
          data.active ? 'border-[var(--cat)]' : 'border-[var(--cat-line)]',
        )}
      >
        <CenterHandles />
        <Icon className="size-5" strokeWidth={1.75} />
        {data.selected > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[0.625rem] font-semibold text-accent-ink">{data.selected}</span>
        )}
      </div>
      <span className="mt-1.5 max-w-36 truncate rounded bg-[color-mix(in_oklab,var(--bg)_80%,transparent)] px-1 text-[0.75rem] font-semibold">{data.name}</span>
      <span className="text-[0.625rem] text-muted">{data.collapsed ? `${data.count} recolhida(s)` : `${data.count} Skill(s)`}</span>
    </div>
  );
});

const SkillNode = memo(function SkillNode({ data }: NodeProps<Node<SkillData>>) {
  const s = data.skill;
  return (
    <div className={cx('map-hue relative', data.dim && 'opacity-20')} style={{ '--h': hueOf(data.category) } as CSSProperties}>
      <NodeToolbar isVisible={data.hovered} position={Position.Top} offset={10}>
        <div className="w-64 rounded-lg border border-border bg-surface p-3 text-left shadow-pop">
          <p className="text-sm font-semibold">{s.name}</p>
          <p className="text-2xs text-muted">{data.category}{s.subcategory ? ` / ${s.subcategory}` : ''}</p>
          <p className="mt-1.5 line-clamp-3 text-[0.75rem] leading-snug text-muted">{s.summary ?? s.description}</p>
          <p className="mt-2 text-2xs text-muted">{data.selected ? 'Clique para remover do pacote' : 'Clique para adicionar ao pacote'}</p>
        </div>
      </NodeToolbar>
      <div className="flex items-center gap-1.5">
        <span
          className={cx(
            'relative block size-[18px] shrink-0 rounded-full border-2 transition-[background-color,box-shadow] duration-150',
            data.selected ? 'border-[var(--cat)] bg-[var(--cat)] shadow-[0_0_0_3px_color-mix(in_oklab,var(--accent)_55%,transparent)]' : 'border-[var(--cat)] bg-surface',
            data.match && 'ring-2 ring-accent ring-offset-2 ring-offset-[var(--bg)]',
          )}
        >
          <CenterHandles />
        </span>
        <span className={cx('max-w-44 truncate rounded px-1 text-[0.75rem] leading-5', data.selected ? 'bg-accent-soft font-semibold text-fg' : 'bg-[color-mix(in_oklab,var(--bg)_80%,transparent)] text-fg')}>{s.name}</span>
      </div>
    </div>
  );
});

const nodeTypes = { center: CenterNode, category: CategoryNode, skill: SkillNode };

/* --------------------------------- Layout -------------------------------- */

interface SimNode extends SimulationNodeDatum {
  id: string;
  r: number;
}

function layout(ids: { id: string; r: number; group?: string }[], links: { source: string; target: string; distance: number; strength: number }[], fixed: Record<string, { x: number; y: number }>, categories: string[]) {
  const angle = (i: number) => (i / Math.max(categories.length, 1)) * Math.PI * 2 - Math.PI / 2;
  const catIndex = new Map(categories.map((c, i) => [c, i]));
  const nodes: SimNode[] = ids.map((n) => {
    const f = fixed[n.id];
    if (n.id === 'center') return { id: n.id, r: n.r, x: 0, y: 0, fx: 0, fy: 0 };
    if (f) return { id: n.id, r: n.r, x: f.x, y: f.y, fx: f.x, fy: f.y };
    const ci = catIndex.get(n.group ?? '') ?? 0;
    const a = angle(ci) + (Math.random() - 0.5) * 0.6;
    const dist = n.id.startsWith('cat:') ? 230 : 330;
    return { id: n.id, r: n.r, x: Math.cos(a) * dist, y: Math.sin(a) * dist };
  });
  const sim = forceSimulation(nodes)
    .force('link', forceLink<SimNode, SimulationLinkDatum<SimNode> & { distance: number; strength: number }>(links.map((l) => ({ ...l })) as never).id((d) => d.id).distance((l) => (l as { distance: number }).distance).strength((l) => (l as { strength: number }).strength))
    .force('charge', forceManyBody<SimNode>().strength((d) => (d.id.startsWith('cat:') ? -900 : -180)))
    .force('collide', forceCollide<SimNode>().radius((d) => d.r + 10).iterations(2))
    .force('x', forceX(0).strength(0.03))
    .force('y', forceY(0).strength(0.03))
    .stop();
  const ticks = ids.length > 300 ? 160 : 320;
  for (let i = 0; i < ticks; i++) sim.tick();
  return new Map(nodes.map((n) => [n.id, { x: n.x ?? 0, y: n.y ?? 0 }]));
}

/* --------------------------------- Grafo --------------------------------- */

export interface GraphProps {
  data: MapData;
  visibleIds: Set<string>;
  selected: Set<string>;
  collapsed: Set<string>;
  activeCategory: string | null;
  onToggleSkill: (id: string) => void;
  onCategoryClick: (name: string) => void;
  onToggleCollapsed: (name: string | 'all-collapse' | 'all-expand') => void;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  focusIds: string[] | null;
}

export function SkillGraph(props: GraphProps) {
  const { data, visibleIds, selected, collapsed, activeCategory } = props;
  const rf = useReactFlow();
  const [hovered, setHovered] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [layoutKey, setLayoutKey] = useState(0);
  const positions = useRef<Record<string, { x: number; y: number }>>(loadPositions());

  const skills = useMemo(() => data.skills.filter((s) => visibleIds.has(s.id)), [data.skills, visibleIds]);
  const categories = useMemo(() => [...new Set(skills.map(categoryOf))].sort((a, b) => a.localeCompare(b)), [skills]);
  const shown = useMemo(() => skills.filter((s) => !collapsed.has(categoryOf(s))), [skills, collapsed]);
  const shownIds = useMemo(() => new Set(shown.map((s) => s.id)), [shown]);
  const relations = useMemo(() => data.relations.filter((r) => shownIds.has(r.source) && shownIds.has(r.target)), [data.relations, shownIds]);

  // Posições: recalculadas só quando a estrutura muda (não a cada seleção ou hover).
  const structureKey = `${categories.join('|')}#${shown.map((s) => s.id).join(',')}#${relations.length}#${layoutKey}`;
  const pos = useMemo(() => {
    const ids = [
      { id: 'center', r: 42 },
      ...categories.map((c) => ({ id: `cat:${c}`, r: 34, group: c })),
      ...shown.map((s) => ({ id: `skill:${s.id}`, r: 16, group: categoryOf(s) })),
    ];
    const links = [
      ...categories.map((c) => ({ source: 'center', target: `cat:${c}`, distance: 210, strength: 0.6 })),
      ...shown.map((s) => ({ source: `cat:${categoryOf(s)}`, target: `skill:${s.id}`, distance: 95, strength: 0.9 })),
      ...relations.map((r) => ({ source: `skill:${r.source}`, target: `skill:${r.target}`, distance: 140, strength: r.kind === 'confirmed' ? 0.12 : 0.04 })),
    ];
    return layout(ids, links, positions.current, categories);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structureKey]);

  // Vizinhança para o destaque ao passar o mouse.
  const neighbors = useMemo(() => {
    if (!hovered) return null;
    const set = new Set<string>([hovered]);
    if (hovered.startsWith('skill:')) {
      const id = hovered.slice(6);
      const s = shown.find((x) => x.id === id);
      if (s) set.add(`cat:${categoryOf(s)}`);
      for (const r of relations) {
        if (r.source === id) set.add(`skill:${r.target}`);
        if (r.target === id) set.add(`skill:${r.source}`);
      }
    } else if (hovered.startsWith('cat:')) {
      const c = hovered.slice(4);
      set.add('center');
      for (const s of shown) if (categoryOf(s) === c) set.add(`skill:${s.id}`);
    }
    return set;
  }, [hovered, shown, relations]);

  const q = query.trim().toLowerCase();
  const matches = useMemo(() => (q.length >= 2 ? shown.filter((s) => s.name.toLowerCase().includes(q) || s.tags.some((t) => t.includes(q))) : []), [q, shown]);
  const matchIds = useMemo(() => new Set(matches.map((m) => m.id)), [matches]);

  const builtNodes = useMemo<MapNode[]>(() => {
    const at = (id: string) => pos.get(id) ?? { x: 0, y: 0 };
    const dim = (id: string) => Boolean(neighbors && !neighbors.has(id));
    return [
      { id: 'center', type: 'center', origin: [0.5, 0.5], position: at('center'), data: { kind: 'center', total: data.skills.length, selected: selected.size }, draggable: false },
      ...categories.map((c): MapNode => ({
        id: `cat:${c}`,
        type: 'category',
        origin: [0.5, 0.3],
        position: at(`cat:${c}`),
        data: { kind: 'category', name: c, count: skills.filter((s) => categoryOf(s) === c).length, selected: skills.filter((s) => categoryOf(s) === c && selected.has(s.id)).length, collapsed: collapsed.has(c), dim: dim(`cat:${c}`), active: activeCategory === c },
      })),
      ...shown.map((s): MapNode => ({
        id: `skill:${s.id}`,
        type: 'skill',
        origin: [0, 0.5],
        position: at(`skill:${s.id}`),
        data: { kind: 'skill', skill: s, category: categoryOf(s), selected: selected.has(s.id), dim: dim(`skill:${s.id}`), hovered: hovered === `skill:${s.id}`, match: matchIds.has(s.id) },
      })),
    ];
  }, [pos, categories, shown, skills, data.skills.length, selected, collapsed, neighbors, hovered, matchIds, activeCategory]);

  const [nodes, setNodes, onNodesChange] = useNodesState<MapNode>(builtNodes);
  // Mantém posições arrastadas: sincroniza dados sem sobrescrever o que o usuário moveu.
  useEffect(() => {
    setNodes((prev) => {
      const moved = new Map(prev.map((n) => [n.id, n.position]));
      return builtNodes.map((n) => (positions.current[n.id] && moved.has(n.id) ? { ...n, position: moved.get(n.id)! } : n));
    });
  }, [builtNodes, setNodes]);

  const edges = useMemo<Edge[]>(() => {
    const active = (a: string, b: string) => !neighbors || (neighbors.has(a) && neighbors.has(b));
    const list: Edge[] = [];
    for (const c of categories) {
      list.push({ id: `e:center:${c}`, source: 'center', target: `cat:${c}`, type: 'straight', style: { stroke: 'var(--border-strong)', strokeWidth: 1, opacity: active('center', `cat:${c}`) ? 0.9 : 0.12 } });
    }
    for (const s of shown) {
      const c = categoryOf(s);
      const on = selected.has(s.id);
      list.push({
        id: `e:cat:${s.id}`,
        source: `cat:${c}`,
        target: `skill:${s.id}`,
        type: 'straight',
        style: { stroke: `oklch(0.62 0.12 ${hueOf(c)})`, strokeWidth: on ? 1.6 : 1, opacity: active(`cat:${c}`, `skill:${s.id}`) ? (on ? 0.9 : 0.5) : 0.08 },
      });
    }
    for (const r of relations) {
      const a = `skill:${r.source}`;
      const b = `skill:${r.target}`;
      const lit = Boolean(neighbors?.has(a) && neighbors?.has(b));
      list.push({
        id: `e:rel:${r.source}:${r.target}`,
        source: a,
        target: b,
        type: 'straight',
        style: {
          stroke: r.kind === 'confirmed' ? 'var(--accent)' : 'var(--muted)',
          strokeWidth: lit ? 1.6 : 1,
          strokeDasharray: r.kind === 'suggested' ? '4 4' : undefined,
          opacity: !neighbors ? (r.kind === 'confirmed' ? 0.55 : 0.3) : lit ? 0.95 : 0.06,
        },
      });
    }
    return list;
  }, [categories, shown, relations, selected, neighbors]);

  // Enquadra ao abrir uma coleção ou focar uma busca.
  useEffect(() => {
    if (!props.focusIds?.length) return;
    const t = setTimeout(() => void rf.fitView({ nodes: props.focusIds!.map((id) => ({ id: `skill:${id}` })), duration: 500, padding: 0.35, maxZoom: 1.4 }), 80);
    return () => clearTimeout(t);
  }, [props.focusIds, rf]);

  const fitAll = useCallback(() => void rf.fitView({ duration: 400, padding: 0.15, maxZoom: 1 }), [rf]);
  const large = data.skills.length > 200;

  return (
    <div className={cx('skill-map relative h-full w-full', large && 'map-large')}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, n) => {
          if (n.id.startsWith('skill:')) props.onToggleSkill(n.id.slice(6));
          else if (n.id.startsWith('cat:')) props.onCategoryClick(n.id.slice(4));
          else fitAll();
        }}
        onNodeMouseEnter={(_, n) => setHovered(n.id)}
        onNodeMouseLeave={() => setHovered(null)}
        onNodeDragStop={(_, n) => {
          positions.current = { ...positions.current, [n.id]: n.position };
          savePositions(positions.current);
        }}
        nodesConnectable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        fitView
        fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
        minZoom={0.15}
        maxZoom={2.5}
        proOptions={{ hideAttribution: true }}
        aria-label="Mapa de Skills"
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="var(--border-strong)" />
        <MiniMap
          pannable
          zoomable
          ariaLabel="Minimapa"
          nodeColor={(n) => (n.type === 'center' ? 'var(--accent)' : n.type === 'category' ? `oklch(0.62 0.12 ${hueOf((n.data as CategoryData).name)})` : (n.data as SkillData).selected ? 'var(--accent)' : 'var(--border-strong)')}
          nodeBorderRadius={20}
          maskColor="color-mix(in oklab, var(--bg) 70%, transparent)"
          style={{ width: 160, height: 110 }}
        />

        <Panel position="top-left">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && matches[0]) void rf.fitView({ nodes: matches.map((m) => ({ id: `skill:${m.id}` })), duration: 450, padding: 0.4, maxZoom: 1.6 });
                if (e.key === 'Escape') setQuery('');
              }}
              placeholder="Buscar no mapa (Enter centraliza)"
              aria-label="Buscar nós no mapa"
              className="h-8 w-full rounded-md border border-border bg-surface pl-8 pr-7 text-[0.8125rem] shadow-sm placeholder:text-muted focus:border-accent focus:outline-none"
            />
            {query && (
              <button type="button" aria-label="Limpar busca" onClick={() => setQuery('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted hover:text-fg">
                <X className="size-3.5" />
              </button>
            )}
            {q.length >= 2 && <p className="mt-1 text-2xs text-muted">{matches.length ? `${matches.length} resultado(s)` : 'Nenhuma Skill visível com esse nome'}</p>}
          </div>
        </Panel>

        <Panel position="top-right">
          <div className="flex flex-col gap-px overflow-hidden rounded-md border border-border bg-surface shadow-sm" role="toolbar" aria-label="Controles do mapa">
            {[
              { label: 'Aproximar', icon: Plus, run: () => void rf.zoomIn({ duration: 200 }) },
              { label: 'Afastar', icon: Minus, run: () => void rf.zoomOut({ duration: 200 }) },
              { label: 'Enquadrar tudo', icon: Expand, run: fitAll },
              { label: 'Centralizar no Cursor', icon: Crosshair, run: () => void rf.setCenter(0, 0, { zoom: 1, duration: 400 }) },
              { label: 'Recolher categorias', icon: ChevronsDownUp, run: () => props.onToggleCollapsed('all-collapse') },
              { label: 'Expandir categorias', icon: ChevronsUpDown, run: () => props.onToggleCollapsed('all-expand') },
              {
                label: 'Reorganizar layout',
                icon: LayoutDashboard,
                run: () => {
                  positions.current = {};
                  savePositions({});
                  setLayoutKey((k) => k + 1);
                  setTimeout(fitAll, 450);
                },
              },
              { label: props.fullscreen ? 'Sair da tela cheia' : 'Tela cheia', icon: props.fullscreen ? Minimize : Maximize, run: props.onToggleFullscreen },
            ].map((b) => (
              <button key={b.label} type="button" onClick={b.run} title={b.label} aria-label={b.label} className="flex size-8 items-center justify-center text-muted hover:bg-hover hover:text-fg">
                <b.icon className="size-4" />
              </button>
            ))}
          </div>
        </Panel>

        <Panel position="bottom-left">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-surface/90 px-2.5 py-1.5 text-2xs text-muted shadow-sm">
            <span className="flex items-center gap-1.5"><span className="block h-px w-5 bg-accent" />Relação confirmada</span>
            <span className="flex items-center gap-1.5"><span className="block h-px w-5 border-t border-dashed border-muted" />Sugerida (regras locais)</span>
            <span className="flex items-center gap-1.5"><span className="block size-2.5 rounded-full bg-accent" />Selecionada</span>
          </div>
        </Panel>
      </ReactFlow>
    </div>
  );
}
