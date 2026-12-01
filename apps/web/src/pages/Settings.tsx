import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, HardDrive, Plus, Trash2 } from 'lucide-react';
import { PageHeader } from '@/components/AppShell';
import { Badge, Button, Dot, ErrorNote, Input, Panel, Spinner, useToast } from '@/components/ui';
import { api, isRemoteUi } from '@/lib/api';
import { qk, useMode, useSettings, useStatus } from '@/lib/queries';
import { AgentConnect } from '@/components/ConnectAgent';
import { useTheme, type ThemePref } from '@/lib/theme';
import { bytes, cx } from '@/lib/format';
import { Link } from 'react-router-dom';
import { AccountSection, SyncSection } from '@/components/CloudSections';
import { cloudConfigured } from '@/lib/auth';

const SECTIONS = [
  ['aparencia', 'Aparência'],
  ...(cloudConfigured ? [['conta', 'Conta'] as const] : []),
  ['armazenamento', 'Armazenamento'],
  ...(cloudConfigured ? [['sincronizacao', 'Sincronização'] as const] : []),
  ['agente', 'Agente local'],
  ['seguranca', 'Segurança'],
  ['backup', 'Backup'],
] as const;

export function Settings() {
  const settings = useSettings();
  const status = useStatus();
  const [theme, setTheme] = useTheme();
  const location = useLocation();
  const qc = useQueryClient();
  const toast = useToast();
  const [dirs, setDirs] = useState<string[]>([]);
  const [newDir, setNewDir] = useState('');
  const browserMode = useMode().data === 'browser';
  useEffect(() => setDirs(settings.data?.authorizedDirs ?? []), [settings.data]);
  useEffect(() => {
    const id = location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }, [location.hash, settings.isSuccess]);

  const saveDirs = useMutation({
    mutationFn: (next: string[]) => api.patch<{ authorizedDirs: string[] }>('/settings', { authorizedDirs: next }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: qk.settings }); setNewDir(''); toast('Diretórios autorizados atualizados'); },
  });
  const backup = useMutation({
    mutationFn: () => api.post<{ file: string }>('/backup'),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: qk.settings }); toast(`Backup salvo em ${r.file}`); },
  });

  const s = settings.data;
  return (
    <>
      <PageHeader title="Configurações" />
      <div className="grid gap-6 lg:grid-cols-[180px_minmax(0,1fr)]">
        <nav aria-label="Seções" className="hidden lg:block">
          <ul className="sticky top-20 space-y-px text-sm">
            {SECTIONS.map(([id, label]) => (
              <li key={id}><a href={`#${id}`} className={cx('block rounded-md px-2.5 py-1.5 hover:bg-hover', location.hash === `#${id}` ? 'text-fg font-medium' : 'text-muted')}>{label}</a></li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 space-y-4">
          <Section id="aparencia" title="Aparência">
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Tema">
              {(['system', 'light', 'dark'] as ThemePref[]).map((t) => (
                <button key={t} type="button" role="radio" aria-checked={theme === t} onClick={() => setTheme(t)} className={cx('h-8 rounded-md border px-3 text-sm', theme === t ? 'border-accent bg-accent-soft text-fg' : 'border-border text-muted hover:text-fg')}>
                  {{ system: 'Seguir o sistema', light: 'Claro', dark: 'Escuro' }[t]}
                </button>
              ))}
            </div>
          </Section>

          {cloudConfigured && (<Section id="conta" title="Conta">
            <AccountSection />
          </Section>)}

          <Section id="armazenamento" title="Armazenamento">
            {!s ? <Spinner /> : (
              <dl className="grid gap-3 text-[0.8125rem] sm:grid-cols-3">
                <div><dt className="text-muted">Pasta de dados</dt><dd className="mt-0.5 break-all font-mono text-2xs">{s.dataDir}</dd></div>
                <div><dt className="text-muted">Arquivos únicos (deduplicados por hash)</dt><dd className="tabular mt-0.5">{s.storage.blobs} · {bytes(s.storage.bytes)}</dd></div>
                <div><dt className="text-muted">Backups</dt><dd className="tabular mt-0.5">{s.storage.backups} arquivos · {bytes(s.storage.backupBytes)}</dd></div>
              </dl>
            )}
          </Section>

          {cloudConfigured && (<Section id="sincronizacao" title="Sincronização">
            <SyncSection />
          </Section>)}

          <Section id="agente" title={isRemoteUi ? 'Agente local (opcional)' : 'Agente local'}>
            {isRemoteUi ? <AgentConnect /> : (<>
            <dl className="grid gap-3 text-[0.8125rem] sm:grid-cols-3">
              <div><dt className="text-muted">Status</dt><dd className="mt-0.5 flex items-center gap-1.5"><Dot tone={status.isSuccess ? 'ok' : 'danger'} />{status.isSuccess ? `Conectado · v${status.data.version}` : 'Offline'}</dd></div>
              <div><dt className="text-muted">Endereço</dt><dd className="mt-0.5 font-mono text-2xs">http://127.0.0.1:4317 (somente local)</dd></div>
              <div><dt className="text-muted">Dispositivo</dt><dd className="mt-0.5 font-mono text-2xs">{s?.deviceId.slice(0, 8) ?? '…'}</dd></div>
            </dl>
            <p className="mt-3 text-[0.8125rem] text-muted">
              O agente escuta apenas em 127.0.0.1, exige token ou sessão, recusa origens e hosts desconhecidos e não oferece execução de comandos. Para encerrá-lo, feche o terminal ou pressione Ctrl+C. Inicialização automática: veja <code className="font-mono">scripts/install-autostart.ps1</code>.
            </p>
            </>)}
          </Section>

          <Section id="seguranca" title="Segurança">
            {!browserMode && (<>
            <p className="text-sm font-medium">Diretórios autorizados</p>
            <p className="mt-0.5 text-[0.8125rem] text-muted">O agente lê pastas apenas dentro da sua pasta de usuário ({s?.homeDir ?? '…'}) e das pastas abaixo.</p>
            <ul className="mt-2 space-y-1.5">
              {dirs.map((d) => (
                <li key={d} className="flex items-center gap-2 rounded-md border border-border px-3 py-1.5">
                  <HardDrive className="size-3.5 text-muted" />
                  <span className="min-w-0 flex-1 truncate font-mono text-2xs">{d}</span>
                  <button type="button" aria-label={`Remover ${d}`} onClick={() => saveDirs.mutate(dirs.filter((x) => x !== d))} className="rounded p-1 text-muted hover:bg-hover hover:text-danger"><Trash2 className="size-3.5" /></button>
                </li>
              ))}
            </ul>
            <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (newDir.trim()) saveDirs.mutate([...dirs, newDir.trim()]); }}>
              <Input value={newDir} onChange={(e) => setNewDir(e.target.value)} placeholder="D:\Projetos" className="flex-1 font-mono" aria-label="Novo diretório autorizado" />
              <Button type="submit" icon={<Plus className="size-3.5" />} loading={saveDirs.isPending} disabled={!newDir.trim()}>Autorizar</Button>
            </form>
            <ErrorNote error={saveDirs.error} className="mt-2" />
            </>)}
            <ul className="mt-4 grid gap-1.5 text-[0.8125rem] text-muted sm:grid-cols-2">
              {['Scripts de Skills nunca são executados', 'Proteção contra Path Traversal e Zip Slip', 'Limites de tamanho e quantidade de arquivos', 'Backup automático antes de substituir ou remover', 'Conteúdo de Skills tratado como não confiável pela IA', 'Logs sem tokens nem cookies'].map((x) => (
                <li key={x} className="flex items-center gap-2"><Badge tone="ok">Ativo</Badge>{x}</li>
              ))}
            </ul>
          </Section>

          <Section id="backup" title="Backup">
            <div className="flex flex-wrap gap-2">
              {!browserMode && <Button icon={<HardDrive className="size-3.5" />} onClick={() => backup.mutate()} loading={backup.isPending}>Criar backup na pasta de dados</Button>}
              <Button icon={<Download className="size-3.5" />} onClick={() => void api.download('GET', '/export/all').catch((e: Error) => toast(e.message, 'danger'))}>Baixar exportação completa</Button>
            </div>
            <p className="mt-2 text-[0.8125rem] text-muted">Inclui metadados, categorias, todas as versões, cópias adaptadas e arquivos originais.</p>
          </Section>
        </div>
      </div>
    </>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <Panel title={title} bodyClass="p-4" className="scroll-mt-20">
      <div id={id} className="-mt-16 pt-16">{children}</div>
    </Panel>
  );
}
