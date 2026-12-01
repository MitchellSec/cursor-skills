import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, ExternalLink, FolderOpen, Plus, RefreshCw } from 'lucide-react';
import { PageHeader } from '@/components/AppShell';
import { CompatBadge, PlatformMark } from '@/components/platform';
import { Badge, Button, Checkbox, Dialog, Dot, EmptyState, ErrorNote, Field, Input, Panel, Spinner, useToast } from '@/components/ui';
import { api } from '@/lib/api';
import { invalidateLibrary, qk, useInstalled, usePlatforms, useSkills } from '@/lib/queries';
import type { ImportPreview, PlatformInfo, Skill } from '@/lib/types';
import { cx } from '@/lib/format';
import { useNavigate } from 'react-router-dom';
import { useImport } from '@/components/ImportDialog';
import { AgentNotice } from '@/components/AgentNotice';

export function Platforms() {
  const platforms = usePlatforms();
  const skills = useSkills();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const refresh = useMutation({
    mutationFn: () => api.post<PlatformInfo[]>('/platforms/refresh'),
    onSuccess: (d) => qc.setQueryData(qk.platforms, d),
  });
  return (
    <>
      <PageHeader
        title="Inteligências artificiais"
        description="Cada IA tem sua própria biblioteca: Skills salvas para ela e o que está de fato instalado nos diretórios oficiais."
        actions={
          <>
            <Button icon={<RefreshCw className="size-3.5" />} onClick={() => refresh.mutate()} loading={refresh.isPending}>Detectar novamente</Button>
            <Button icon={<Plus className="size-3.5" />} onClick={() => setAdding(true)}>Adicionar plataforma</Button>
          </>
        }
      />
      <AgentNotice>No navegador você salva Skills para cada IA e baixa os pacotes. Para detectar as IAs deste computador e instalar direto nas pastas delas, use o agente local.</AgentNotice>
      {platforms.isLoading ? (
        <Spinner />
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-surface">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[0.8125rem] text-muted">
                <th className="py-2 pl-4 font-medium">Plataforma</th>
                <th className="hidden py-2 font-medium md:table-cell">Diretório de Skills</th>
                <th className="py-2 font-medium">Salvas</th>
                <th className="py-2 pr-4 font-medium">Instaladas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(platforms.data ?? []).map((p) => {
                const saved = (skills.data ?? []).filter((s) => s.platforms.some((x) => x.platformId === p.id)).length;
                const inst = (skills.data ?? []).filter((s) => s.installations.some((x) => x.platformId === p.id)).length;
                return (
                  <tr key={p.id} className="hover:bg-hover">
                    <td className="py-3 pl-4">
                      <Link to={`/ias/${p.id}`} className="flex items-center gap-3">
                        <PlatformMark platform={p} size="lg" />
                        <span>
                          <span className="block font-medium">{p.name}{!p.builtin && <Badge className="ml-2">Personalizada</Badge>}</span>
                          <span className="flex items-center gap-1.5 text-2xs text-muted">
                            <Dot tone={p.detected ? 'ok' : 'neutral'} />
                            {p.detected ? `Detectado${p.version ? ` · v${p.version}` : ''}` : 'Não detectado'}
                          </span>
                        </span>
                      </Link>
                    </td>
                    <td className="hidden py-3 font-mono text-2xs text-muted md:table-cell">{p.userSkillsDir}</td>
                    <td className="tabular py-3">{saved}</td>
                    <td className="tabular py-3 pr-4">{inst}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 max-w-[80ch] text-[0.8125rem] text-muted">
        As quatro plataformas seguem o padrão aberto Agent Skills (pasta com SKILL.md). O Cursor só escreve na pasta da Skill instalada e nunca altera outras configurações das IAs.
      </p>
      <AddPlatformDialog open={adding} onClose={() => setAdding(false)} />
    </>
  );
}

function AddPlatformDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState('');
  const [dir, setDir] = useState('');
  const [proj, setProj] = useState('');
  const qc = useQueryClient();
  const add = useMutation({
    mutationFn: () => api.post<PlatformInfo[]>('/platforms/custom', { name, userSkillsDir: dir, projectSkillsDir: proj.trim() || null }),
    onSuccess: (d) => {
      qc.setQueryData(qk.platforms, d);
      onClose();
    },
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Adicionar plataforma"
      description="Para ferramentas que leem Skills no formato Agent Skills a partir de uma pasta."
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" onClick={() => add.mutate()} loading={add.isPending} disabled={name.trim().length < 2 || dir.trim().length < 3}>Adicionar</Button></>}
    >
      <div className="space-y-3">
        <Field label="Nome">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="Minha ferramenta" />}</Field>
        <Field label="Pasta de Skills do usuário" hint="Dentro da sua pasta de usuário ou de um diretório autorizado.">{(id) => <Input id={id} value={dir} onChange={(e) => setDir(e.target.value)} className="font-mono" placeholder="C:\Users\voce\.ferramenta\skills" />}</Field>
        <Field label="Pasta por projeto (opcional)" hint="Relativa à raiz do projeto, ex.: .ferramenta/skills">{(id) => <Input id={id} value={proj} onChange={(e) => setProj(e.target.value)} className="font-mono" />}</Field>
        <ErrorNote error={add.error} />
      </div>
    </Dialog>
  );
}

export function PlatformDetail() {
  const { pid = '' } = useParams();
  const platforms = usePlatforms();
  const skills = useSkills();
  const installed = useInstalled(pid);
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const openImport = useImport();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const p = platforms.data?.find((x) => x.id === pid);
  const mine = (skills.data ?? []).filter((s) => s.platforms.some((x) => x.platformId === pid));

  const bulkInstall = useMutation({
    mutationFn: async (ids: string[]) => {
      const results: { name: string; ok: boolean; error?: string }[] = [];
      for (const id of ids) {
        const s = mine.find((x) => x.id === id)!;
        try {
          await api.post<Skill>(`/skills/${id}/install`, { platformId: pid, scope: 'user' });
          results.push({ name: s.name, ok: true });
        } catch (e) {
          results.push({ name: s.name, ok: false, error: (e as Error).message });
        }
      }
      return results;
    },
    onSuccess: (r) => {
      invalidateLibrary(qc);
      void qc.invalidateQueries({ queryKey: qk.installed(pid) });
      setSelected(new Set());
      const fails = r.filter((x) => !x.ok);
      toast(fails.length ? `${r.length - fails.length} instalada(s); ${fails.length} falharam: ${fails.map((f) => `${f.name} (${f.error})`).join('; ')}` : `${r.length} Skill(s) instalada(s) em ${p?.name}`, fails.length ? 'danger' : 'ok');
    },
  });
  // Analisa a pasta instalada e abre a revisão + seleção de IAs (nada é salvo sem confirmação).
  const importInstalled = useMutation({
    mutationFn: (slug: string) => api.post<ImportPreview>(`/platforms/${pid}/import-installed`, { slug }),
    onSuccess: (preview) => openImport({ preview, platforms: [pid] }),
    onError: (e: Error) => toast(e.message, 'danger'),
  });

  if (!p) return platforms.isLoading ? <Spinner /> : <ErrorNote error="Plataforma não encontrada" />;
  const unmanaged = (installed.data ?? []).filter((x) => !x.managed && !x.inLibrary);

  return (
    <>
      <Link to="/ias" className="mb-3 inline-flex items-center gap-1 text-[0.8125rem] text-muted hover:text-fg"><ArrowLeft className="size-3.5" /> Inteligências artificiais</Link>
      <div className="mb-6 flex flex-wrap items-center gap-4">
        <PlatformMark platform={p} size="lg" />
        <div className="min-w-0 flex-1">
          <h1 className="text-[1.625rem] font-semibold leading-tight tracking-[-0.025em]">{p.name}</h1>
          <p className="flex flex-wrap items-center gap-x-3 text-[0.8125rem] text-muted">
            <span className="flex items-center gap-1.5"><Dot tone={p.detected ? 'ok' : 'neutral'} />{p.detected ? `Detectado${p.version ? ` · v${p.version}` : ''}` : 'Não detectado neste computador'}</span>
            {p.configDir && <span className="font-mono text-2xs">{p.configDir}</span>}
            {p.docsUrl && <a href={p.docsUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-accent-text hover:underline">Documentação <ExternalLink className="size-3" /></a>}
          </p>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel
          title={`Biblioteca do ${p.name}`}
          actions={selected.size > 0 && <Button size="sm" variant="primary" icon={<Download className="size-3.5" />} onClick={() => bulkInstall.mutate([...selected])} loading={bulkInstall.isPending}>Instalar {selected.size}</Button>}
        >
          {mine.length === 0 ? (
            <div className="p-4"><EmptyState title={`Nenhuma Skill salva para ${p.name}`}>Use “Salvar Skill” em uma Skill da biblioteca e marque {p.name}.</EmptyState></div>
          ) : (
            <ul className="divide-y divide-border">
              {mine.map((s) => {
                const link = s.platforms.find((x) => x.platformId === pid)!;
                const inst = s.installations.filter((i) => i.platformId === pid);
                const outdated = inst.some((i) => i.versionNo !== s.currentVersion);
                return (
                  <li key={s.id} className="flex items-center gap-3 px-4 py-2.5">
                    <Checkbox checked={selected.has(s.id)} onChange={(v) => setSelected((x) => { const n = new Set(x); if (v) n.add(s.id); else n.delete(s.id); return n; })} label={`Selecionar ${s.name}`} className={link.status === 'incompatible' ? 'pointer-events-none opacity-40' : ''} />
                    <Link to={`/skills/${s.id}`} className="min-w-0 flex-1">
                      <span className="block font-medium hover:underline">{s.name}</span>
                      <span className="block truncate text-[0.8125rem] text-muted">{s.summary ?? s.description}</span>
                    </Link>
                    <CompatBadge status={link.status} />
                    <span className={cx('w-28 text-right text-[0.8125rem]', inst.length ? (outdated ? 'text-warn' : 'text-fg') : 'text-muted')}>
                      {inst.length ? (outdated ? 'Atualização disponível' : 'Instalada') : 'Não instalada'}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <ErrorNote error={bulkInstall.error} className="m-4" />
        </Panel>

        <Panel title="Encontradas no diretório" actions={<span className="text-2xs text-muted">{installed.data?.length ?? 0}</span>}>
          {installed.isLoading ? (
            <div className="p-4"><Spinner /></div>
          ) : installed.data?.length === 0 ? (
            <p className="p-4 text-[0.8125rem] text-muted">Nenhuma Skill na pasta <span className="font-mono text-2xs">{p.userSkillsDir}</span>.</p>
          ) : (
            <ul className="divide-y divide-border">
              {installed.data?.map((x) => (
                <li key={x.path} className="flex items-center gap-2 px-4 py-2 text-[0.8125rem]">
                  <FolderOpen className="size-3.5 shrink-0 text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{x.name}</span>
                    <span className="block truncate font-mono text-2xs text-muted">{x.slug}/</span>
                  </span>
                  {x.managed ? (
                    <Button size="sm" variant="ghost" onClick={() => navigate(`/skills/${x.skillId}`)}>{x.outdated ? 'Desatualizada' : 'Gerenciada'}</Button>
                  ) : x.inLibrary ? (
                    <Button size="sm" variant="ghost" onClick={() => navigate(`/skills/${x.inLibrary}`)}>Na biblioteca</Button>
                  ) : (
                    <Button size="sm" onClick={() => importInstalled.mutate(x.slug)} loading={importInstalled.isPending && importInstalled.variables === x.slug}>Importar</Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {unmanaged.length > 0 && <p className="border-t border-border px-4 py-2 text-2xs text-muted">Importar copia a Skill para a biblioteca; a pasta instalada não é alterada.</p>}
        </Panel>
      </div>
    </>
  );
}
