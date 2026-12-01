import { Link } from 'react-router-dom';
import { ArrowUpRight, Compass, Download, FilePlus2, Network, Upload } from 'lucide-react';
import { SOURCE_LABEL } from '@cursor/shared';
import { PageHeader } from '@/components/AppShell';
import { useImport } from '@/components/ImportDialog';
import { MatrixLegend, PlatformMark, PlatformMatrix } from '@/components/platform';
import { Badge, Button, Dot, EmptyState, ErrorNote, Kbd, Panel, Spinner } from '@/components/ui';
import { useDashboard, usePlatforms, useSkills, useStatus } from '@/lib/queries';
import { cx, relativeTime } from '@/lib/format';
import { cloudConfigured } from '@/lib/auth';

function Stat({ label, value, to, note }: { label: string; value: number | string; to: string; note?: string }) {
  return (
    <Link to={to} className="group flex min-w-0 flex-col gap-0.5 px-4 py-3 transition-colors hover:bg-hover">
      <span className="text-[0.8125rem] text-muted">{label}</span>
      <span className="flex items-baseline gap-2">
        <span className="tabular text-xl font-semibold tracking-tight">{value}</span>
        {note && <span className="truncate text-2xs text-muted">{note}</span>}
      </span>
    </Link>
  );
}

export function Overview() {
  const dash = useDashboard();
  const skills = useSkills();
  const platforms = usePlatforms();
  const status = useStatus();
  const openImport = useImport();

  if (dash.isLoading) return <div className="flex justify-center py-20"><Spinner /></div>;
  if (dash.error) return <ErrorNote error={dash.error} />;
  const d = dash.data!;
  const plist = platforms.data ?? [];
  const recent = (skills.data ?? []).filter((s) => d.recent.some((r) => r.id === s.id)).sort((a, b) => b.importedAt.localeCompare(a.importedAt));


  return (
    <>
      <PageHeader
        title="Visão geral"
        description="Sua biblioteca de Skills, as IAs deste computador e o que precisa de atenção."
      />

      <div className="grid grid-cols-2 divide-x divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface sm:grid-cols-3 lg:grid-cols-5 lg:divide-y-0 [&>*]:border-border">
        <Stat label="Skills salvas" value={d.totalSkills} to="/skills" note={d.favorites ? `${d.favorites} favorita(s)` : undefined} />
        <Stat label="Instaladas aqui" value={d.installedSkills} to="/ias" />
        <Stat label="IAs configuradas" value={d.configuredPlatforms} to="/ias" note={`${d.detectedPlatforms} detectada(s)`} />
        <Stat label="Sem categoria" value={(skills.data ?? []).filter((s) => !s.category).length} to="/skills?categoria=Sem%20categoria" note="classifique manualmente" />
        <Stat label="Para revisar" value={d.riskySkills} to="/skills?risco=1" note="riscos sinalizados" />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1.5 text-[0.8125rem] text-muted">
        <span className="flex items-center gap-1.5"><Dot tone={status.isSuccess ? 'ok' : 'danger'} />Agente local {status.isSuccess ? `v${status.data.version}` : 'offline'}</span>
        {cloudConfigured && <span className="flex items-center gap-1.5"><Dot tone="neutral" />Sincronização: em Configurações</span>}
        <span className="flex items-center gap-1.5"><Dot tone="neutral" />Atualizações: verifique por Skill em Minhas Skills</span>
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-4">
          <Panel title="Adicionadas recentemente" actions={<Link to="/skills" className="text-[0.8125rem] text-muted hover:text-fg">Ver biblioteca</Link>}>
            {recent.length === 0 ? (
              <div className="p-4">
                <EmptyState title="Sua biblioteca está vazia" action={<Button variant="primary" onClick={() => openImport({ source: 'github' })}>Importar a primeira Skill</Button>}>
                  Importe do GitHub, de um ZIP, de uma pasta ou detecte Skills já instaladas nas suas IAs em <Link className="text-accent-text underline" to="/ias">Inteligências artificiais</Link>.
                </EmptyState>
              </div>
            ) : (
              <>
                <ul className="divide-y divide-border">
                  {recent.map((s) => (
                    <li key={s.id}>
                      <Link to={`/skills/${s.id}`} className="flex items-center gap-4 px-4 py-2.5 hover:bg-hover">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate font-medium">{s.name}</span>
                            {s.category && <Badge>{s.category}</Badge>}
                          </div>
                          <p className="truncate text-[0.8125rem] text-muted">{s.summary ?? s.description}</p>
                        </div>
                        <span className="hidden text-2xs text-muted sm:block">{SOURCE_LABEL[s.sourceType]} · {relativeTime(s.importedAt)}</span>
                        <PlatformMatrix skill={s} platforms={plist} />
                      </Link>
                    </li>
                  ))}
                </ul>
                <div className="border-t border-border px-4 py-2"><MatrixLegend /></div>
              </>
            )}
          </Panel>

          <Panel title="Atividade">
            {d.activity.length === 0 ? (
              <p className="px-4 py-4 text-sm text-muted">Importações, instalações e organizações aparecem aqui.</p>
            ) : (
              <ol className="px-4 py-2">
                {d.activity.map((a, i) => (
                  <li key={a.id} className="relative flex gap-3 py-1.5 pl-4 text-[0.8125rem]">
                    <span className={cx('absolute left-0 top-[11px] size-1.5 rounded-full', i === 0 ? 'bg-accent' : 'bg-border-strong')} aria-hidden />
                    <span className="flex-1">{a.message}</span>
                    <time className="shrink-0 text-2xs text-muted" dateTime={a.at}>{relativeTime(a.at)}</time>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>

        <div className="space-y-4">
          <Panel title="Ações rápidas" bodyClass="p-1.5">
            {[
              { label: 'Importar Skill', icon: Upload, run: () => openImport() },
              { label: 'Criar Skill', icon: FilePlus2, run: () => openImport({ source: 'manual' }) },
              { label: 'Explorar Skills', icon: Compass, to: '/explorar' },
              { label: 'Abrir o Skill Map', icon: Network, to: '/mapa' },
              { label: 'Instalar Skill', icon: Download, to: '/ias' },
            ].map((a) =>
              a.to ? (
                <Link key={a.label} to={a.to} className="flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-hover">
                  <a.icon className="size-4 text-muted" />
                  <span className="flex-1">{a.label}</span>
                  <ArrowUpRight className="size-3.5 text-muted" />
                </Link>
              ) : (
                <button key={a.label} type="button" onClick={a.run} className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-hover">
                  <a.icon className="size-4 text-muted" />
                  <span className="flex-1 text-left">{a.label}</span>
                </button>
              ),
            )}
            <p className="flex items-center gap-1.5 px-2.5 pb-1 pt-2 text-2xs text-muted">Busca global <Kbd>Ctrl</Kbd><Kbd>K</Kbd></p>
          </Panel>

          <Panel title="IAs neste computador" actions={<Link to="/ias" className="text-[0.8125rem] text-muted hover:text-fg">Gerenciar</Link>}>
            <ul className="divide-y divide-border">
              {plist.map((p) => {
                const saved = (skills.data ?? []).filter((s) => s.platforms.some((x) => x.platformId === p.id)).length;
                const inst = (skills.data ?? []).filter((s) => s.installations.some((x) => x.platformId === p.id)).length;
                return (
                  <li key={p.id}>
                    <Link to={`/ias/${p.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-hover">
                      <PlatformMark platform={p} />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium">{p.name}</div>
                        <div className="text-2xs text-muted">{p.detected ? `Detectado${p.version ? ` · v${p.version}` : ''}` : 'Não detectado'}</div>
                      </div>
                      <span className="tabular text-2xs text-muted">{saved} salvas · {inst} inst.</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Panel>
        </div>
      </div>
    </>
  );
}
