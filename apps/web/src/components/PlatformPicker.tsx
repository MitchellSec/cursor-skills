import { useState } from 'react';
import { ChevronRight, ExternalLink } from 'lucide-react';
import type { CompatResult, PlatformInfo } from '@/lib/types';
import { cx } from '@/lib/format';
import { Checkbox } from './ui';
import { CompatBadge, PlatformMark } from './platform';

export const SAVE_QUESTION = 'Em quais inteligências artificiais deseja utilizar esta Skill?';

/**
 * Seleção de plataformas com status de compatibilidade e as alterações que a adaptação faria.
 * Nada aqui é aplicado em silêncio: mudanças e limitações aparecem antes de confirmar.
 */
export function PlatformPicker({ platforms, compat, selected, onToggle }: { platforms: PlatformInfo[]; compat: Record<string, CompatResult> | undefined; selected: Set<string>; onToggle: (id: string, on: boolean) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
      {platforms.map((p) => {
        const c = compat?.[p.id];
        const status = c?.status ?? 'unverified';
        const disabled = status === 'incompatible';
        const details = (c?.changes.length ?? 0) + (c?.issues.length ?? 0) > 0;
        const isOpen = open === p.id;
        return (
          <li key={p.id} className={cx('bg-surface', selected.has(p.id) && 'bg-[color-mix(in_oklab,var(--accent)_5%,var(--surface))]')}>
            <div className="flex items-center gap-3 px-3 py-2.5">
              <Checkbox checked={selected.has(p.id)} onChange={(v) => onToggle(p.id, v)} label={`Usar em ${p.name}`} className={disabled ? 'pointer-events-none opacity-40' : ''} />
              <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => !disabled && onToggle(p.id, !selected.has(p.id))} disabled={disabled}>
                <PlatformMark platform={p} />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{p.name}</span>
                  <span className="block truncate text-2xs text-muted">
                    {p.detected ? `Detectado${p.version ? ` · v${p.version}` : ''}` : 'Não detectado neste computador'} · {p.userSkillsDir}
                  </span>
                </span>
              </button>
              <CompatBadge status={status} />
              {details ? (
                <button type="button" onClick={() => setOpen(isOpen ? null : p.id)} aria-expanded={isOpen} aria-label={`Detalhes de ${p.name}`} className="rounded p-1 text-muted hover:bg-hover hover:text-fg">
                  <ChevronRight className={cx('size-4 transition-transform duration-200', isOpen && 'rotate-90')} />
                </button>
              ) : (
                <span className="w-6" />
              )}
            </div>
            {isOpen && c && (
              <div className="space-y-2 border-t border-border bg-sunken/60 px-3 py-2.5 pl-[3.25rem] text-[0.8125rem]">
                {c.changes.length > 0 && (
                  <div>
                    <p className="font-medium">Adaptação (cópia derivada; o original fica intacto)</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted">
                      {c.changes.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {c.issues.length > 0 && (
                  <div>
                    <p className="font-medium">Limitações</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted">
                      {c.issues.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {p.docsUrl && (
                  <a href={p.docsUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-accent-text hover:underline">
                    Documentação oficial <ExternalLink className="size-3" />
                  </a>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
