import { COMPAT_LABEL } from '@cursor/shared';
import type { CompatStatus, PlatformInfo, Skill } from '@/lib/types';
import { cx } from '@/lib/format';
import { Badge, type Tone } from './ui';

/** Monogramas: identificam a plataforma sem reproduzir logotipos de terceiros. */
const MONO: Record<string, string> = { 'claude-code': 'CC', codex: 'CX', 'gemini-cli': 'GM', copilot: 'CP' };
export const monogram = (p: { id: string; name: string }) => MONO[p.id] ?? p.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase();

export function PlatformMark({ platform, size = 'md' }: { platform: { id: string; name: string }; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span
      aria-hidden
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-md border border-border bg-sunken font-semibold tracking-tight text-fg',
        size === 'sm' && 'size-5 text-[0.5625rem]',
        size === 'md' && 'size-7 text-2xs',
        size === 'lg' && 'size-10 text-sm',
      )}
    >
      {monogram(platform)}
    </span>
  );
}

export const COMPAT_TONE: Record<CompatStatus, Tone> = {
  compatible: 'ok',
  'needs-adaptation': 'warn',
  partial: 'warn',
  incompatible: 'danger',
  unverified: 'neutral',
};

export function CompatBadge({ status }: { status: CompatStatus }) {
  return <Badge tone={COMPAT_TONE[status]}>{COMPAT_LABEL[status]}</Badge>;
}

type CellState = 'none' | 'saved' | 'adapted' | 'installed' | 'incompatible';

function cellState(skill: Skill, platformId: string): { state: CellState; label: string } {
  const link = skill.platforms.find((p) => p.platformId === platformId);
  const installed = skill.installations.some((i) => i.platformId === platformId);
  if (installed) return { state: 'installed', label: 'Instalada' };
  if (!link) return { state: 'none', label: 'Não salva' };
  if (link.status === 'incompatible') return { state: 'incompatible', label: 'Não compatível' };
  if (link.adaptedManifest || link.status === 'partial' || link.status === 'needs-adaptation') return { state: 'adapted', label: `Salva · ${COMPAT_LABEL[link.status]}` };
  return { state: 'saved', label: 'Salva · Compatível' };
}

const CELL: Record<CellState, string> = {
  none: 'border-border bg-transparent',
  saved: 'border-border-strong bg-[color-mix(in_oklab,var(--text)_14%,var(--surface))]',
  adapted: 'border-[color-mix(in_oklab,var(--warn)_55%,transparent)] bg-warn-soft',
  installed: 'border-[color-mix(in_oklab,var(--accent)_70%,black)] bg-accent',
  incompatible: 'border-[color-mix(in_oklab,var(--danger)_45%,transparent)] bg-[repeating-linear-gradient(135deg,transparent_0_3px,color-mix(in_oklab,var(--danger)_45%,transparent)_3px_4px)]',
};

/**
 * Matriz de plataformas: uma célula por IA. Vazia = não salva, cinza = salva,
 * âmbar = salva com adaptação/limitações, destaque = instalada, hachurada = incompatível.
 */
export function PlatformMatrix({ skill, platforms, size = 'md', showLabels = false }: { skill: Skill; platforms: Pick<PlatformInfo, 'id' | 'name'>[]; size?: 'md' | 'lg'; showLabels?: boolean }) {
  return (
    <ul className={cx('flex items-center', size === 'lg' ? 'gap-2' : 'gap-1')} aria-label="Status por plataforma">
      {platforms.map((p, i) => {
        const { state, label } = cellState(skill, p.id);
        return (
          <li key={p.id} className="flex flex-col items-center gap-1" title={`${p.name}: ${label}`}>
            <span
              className={cx('relative block rounded-[4px] border animate-cell', CELL[state], size === 'lg' ? 'size-7' : 'size-[18px]')}
              style={{ animationDelay: `${i * 35}ms` }}
            >
              {size === 'lg' && <span className={cx('absolute inset-0 flex items-center justify-center text-[0.625rem] font-semibold', state === 'installed' ? 'text-accent-ink' : 'text-muted')}>{monogram(p)}</span>}
            </span>
            <span className="sr-only">
              {p.name}: {label}
            </span>
            {showLabels && <span className="text-2xs text-muted">{p.name}</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function MatrixLegend() {
  const items: [CellState, string][] = [
    ['none', 'Não salva'],
    ['saved', 'Salva'],
    ['adapted', 'Com adaptação'],
    ['installed', 'Instalada'],
    ['incompatible', 'Incompatível'],
  ];
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-muted">
      {items.map(([s, l]) => (
        <li key={s} className="flex items-center gap-1.5">
          <span className={cx('block size-2.5 rounded-[3px] border', CELL[s])} aria-hidden />
          {l}
        </li>
      ))}
    </ul>
  );
}

/** Cabeçalho de coluna alinhado às células da matriz. */
export function MatrixHeader({ platforms }: { platforms: Pick<PlatformInfo, 'id' | 'name'>[] }) {
  return (
    <span className="flex gap-1" aria-hidden>
      {platforms.map((p) => (
        <span key={p.id} className="w-[18px] text-center text-[0.625rem] font-semibold leading-none text-muted" title={p.name}>
          {monogram(p)}
        </span>
      ))}
    </span>
  );
}
