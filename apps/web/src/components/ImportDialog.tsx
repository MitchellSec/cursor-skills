import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, FileArchive, FileText, FolderOpen, GitBranch, Github, PenLine, ShieldAlert, Upload } from 'lucide-react';
import { SOURCE_LABEL, type CompatStatus } from '@cursor/shared';
import { api } from '@/lib/api';
import { invalidateLibrary, useMode, usePlatforms } from '@/lib/queries';
import type { CompatResult, ImportCandidate, ImportPreview, Skill } from '@/lib/types';
import { bytes, cx, plural } from '@/lib/format';
import { Badge, Button, Checkbox, Dialog, ErrorNote, Field, Input, Spinner, Textarea, useToast } from './ui';
import { PlatformPicker, SAVE_QUESTION } from './PlatformPicker';

type Source = 'github' | 'git' | 'zip' | 'folder' | 'skill-md' | 'manual';
interface OpenOptions {
  source?: Source;
  url?: string;
  /** Pré-visualização já pronta (ex.: Skill detectada em uma IA): abre direto na revisão. */
  preview?: ImportPreview;
  platforms?: string[];
}

const defaultChosen = (p: ImportPreview) => new Set(p.candidates.filter((c) => c.validation.errors.length === 0 && c.duplicateOf?.kind !== 'identical').map((c) => c.root));

const ImportCtx = createContext<(opts?: OpenOptions) => void>(() => undefined);
export const useImport = () => useContext(ImportCtx);

export function ImportProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ open: boolean; opts: OpenOptions; key: number }>({ open: false, opts: {}, key: 0 });
  const open = useMemo(() => (opts: OpenOptions = {}) => setState((s) => ({ open: true, opts, key: s.key + 1 })), []);
  return (
    <ImportCtx.Provider value={open}>
      {children}
      <ImportDialog key={state.key} open={state.open} initial={state.opts} onClose={() => setState((s) => ({ ...s, open: false }))} />
    </ImportCtx.Provider>
  );
}

const SOURCES: { id: Source; label: string; icon: ReactNode }[] = [
  { id: 'github', label: 'GitHub', icon: <Github className="size-4" /> },
  { id: 'git', label: 'Git', icon: <GitBranch className="size-4" /> },
  { id: 'zip', label: 'ZIP', icon: <FileArchive className="size-4" /> },
  { id: 'folder', label: 'Pasta local', icon: <FolderOpen className="size-4" /> },
  { id: 'skill-md', label: 'SKILL.md', icon: <FileText className="size-4" /> },
  { id: 'manual', label: 'Criar', icon: <PenLine className="size-4" /> },
];

const RANK: CompatStatus[] = ['compatible', 'unverified', 'partial', 'needs-adaptation', 'incompatible'];

/** Compatibilidade agregada das Skills escolhidas: vale o pior caso de cada plataforma. */
function aggregate(cands: ImportCandidate[]): Record<string, CompatResult> {
  const out: Record<string, CompatResult> = {};
  for (const c of cands) {
    for (const [pid, r] of Object.entries(c.compat)) {
      const prev = out[pid];
      const prefix = cands.length > 1 ? `${c.name}: ` : '';
      if (!prev) out[pid] = { status: r.status, changes: r.changes.map((x) => prefix + x), issues: r.issues.map((x) => prefix + x) };
      else {
        if (RANK.indexOf(r.status) > RANK.indexOf(prev.status)) prev.status = r.status;
        prev.changes.push(...r.changes.map((x) => prefix + x));
        prev.issues.push(...r.issues.map((x) => prefix + x));
      }
    }
  }
  return out;
}

function ImportDialog({ open, initial, onClose }: { open: boolean; initial: OpenOptions; onClose: () => void }) {
  const [source, setSource] = useState<Source>(initial.source ?? 'github');
  const [step, setStep] = useState<'source' | 'review' | 'platforms'>(initial.preview ? 'review' : 'source');
  const [url, setUrl] = useState(initial.url ?? '');
  const [folder, setFolder] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [manual, setManual] = useState({ name: '', description: '', body: '' });
  const [preview, setPreview] = useState<ImportPreview | null>(initial.preview ?? null);
  const [chosen, setChosen] = useState<Set<string>>(initial.preview ? defaultChosen(initial.preview) : new Set());
  const [platformSel, setPlatformSel] = useState<Set<string>>(new Set(initial.platforms ?? ['claude-code']));
  const [viewing, setViewing] = useState<ImportCandidate | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const platforms = usePlatforms();
  const browserMode = useMode().data === 'browser';
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();

  const analyze = useMutation({
    mutationFn: async (): Promise<ImportPreview> => {
      if (source === 'zip' || source === 'skill-md') {
        if (!file) throw new Error('Escolha um arquivo');
        return api.upload<ImportPreview>(`/import/upload?kind=${source}&filename=${encodeURIComponent(file.name)}`, file);
      }
      if (source === 'github') return api.post<ImportPreview>('/import/preview', { type: 'github', url: url.trim() });
      if (source === 'git') return api.post<ImportPreview>('/import/preview', { type: 'git', url: url.trim() });
      if (source === 'folder') return api.post<ImportPreview>('/import/preview', { type: 'folder', path: folder.trim() });
      return api.post<ImportPreview>('/import/preview', { type: 'manual', ...manual });
    },
    onSuccess: (p) => {
      setPreview(p);
      setChosen(defaultChosen(p));
      setStep('review');
    },
  });

  const commit = useMutation({
    mutationFn: () => api.post<Skill[]>('/import/commit', { stagingId: preview!.stagingId, roots: [...chosen], platformIds: [...platformSel] }),
    onSuccess: (saved) => {
      invalidateLibrary(qc);
      toast(saved.length === 1 ? `${saved[0]!.name} salva na biblioteca` : `${saved.length} Skills salvas na biblioteca`);
      onClose();
      if (saved.length === 1) navigate(`/skills/${saved[0]!.id}`);
      else navigate('/skills');
    },
  });

  const chosenCands = preview?.candidates.filter((c) => chosen.has(c.root)) ?? [];
  const canAnalyze =
    (source === 'github' && /^https:\/\/(www\.)?github\.com\/.+\/.+/.test(url.trim())) ||
    (source === 'git' && url.trim().startsWith('https://')) ||
    (source === 'folder' && folder.trim().length > 2) ||
    ((source === 'zip' || source === 'skill-md') && file) ||
    (source === 'manual' && manual.name.trim() && manual.description.trim());

  const title = step === 'platforms' ? SAVE_QUESTION : step === 'review' ? 'Revisar antes de salvar' : 'Importar Skill';
  const description =
    step === 'source'
      ? 'Nada é executado durante a importação. Scripts são preservados e apenas analisados.'
      : step === 'review'
        ? `${plural(preview?.candidates.length ?? 0, 'Skill encontrada', 'Skills encontradas')} em ${preview ? SOURCE_LABEL[preview.sourceType] : ''}`
        : 'A Skill original é preservada. Salvar não instala.';

  const footer =
    step === 'source' ? (
      <>
        <Button onClick={onClose}>Cancelar</Button>
        <Button variant="primary" onClick={() => analyze.mutate()} loading={analyze.isPending} disabled={!canAnalyze}>
          Analisar
        </Button>
      </>
    ) : step === 'review' ? (
      <>
        <Button variant="ghost" icon={<ArrowLeft className="size-3.5" />} onClick={() => setStep('source')} className="mr-auto">
          Voltar
        </Button>
        <Button onClick={onClose}>Cancelar</Button>
        <Button variant="primary" onClick={() => setStep('platforms')} disabled={chosen.size === 0}>
          Continuar com {chosen.size}
        </Button>
      </>
    ) : (
      <>
        <Button variant="ghost" icon={<ArrowLeft className="size-3.5" />} onClick={() => setStep('review')} className="mr-auto">
          Voltar
        </Button>
        <Button onClick={onClose}>Cancelar</Button>
        <Button variant="primary" onClick={() => commit.mutate()} loading={commit.isPending}>
          Salvar Skill{chosen.size > 1 ? 's' : ''}
        </Button>
      </>
    );

  return (
    <Dialog open={open} onClose={onClose} title={title} description={description} footer={footer} width="max-w-2xl">
      {step === 'source' && (
        <div className="space-y-4">
          <div role="tablist" aria-label="Origem" className={cx('grid grid-cols-3 gap-1 rounded-lg border border-border bg-sunken p-1', browserMode ? 'sm:grid-cols-4' : 'sm:grid-cols-6')}>
            {SOURCES.filter((s) => !(browserMode && (s.id === 'git' || s.id === 'folder'))).map((s) => (
              <button
                key={s.id}
                role="tab"
                type="button"
                aria-selected={source === s.id}
                onClick={() => {
                  setSource(s.id);
                  analyze.reset();
                }}
                className={cx('flex h-14 flex-col items-center justify-center gap-1 rounded-md text-[0.8125rem] transition-colors', source === s.id ? 'bg-surface text-fg shadow-sm ring-1 ring-border' : 'text-muted hover:text-fg')}
              >
                {s.icon}
                {s.label}
              </button>
            ))}
          </div>

          {source === 'github' && (
            <Field label="URL do GitHub" hint="Repositório, pasta (/tree/…) ou arquivo SKILL.md (/blob/…). Repositórios com várias Skills são separados automaticamente.">
              {(id) => <Input id={id} autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/dono/repositorio/tree/main/skills/minha-skill" />}
            </Field>
          )}
          {source === 'git' && (
            <Field label="URL do repositório Git" hint="Somente https. O clone é superficial, sem hooks e sem submódulos, e é apagado após a leitura.">
              {(id) => <Input id={id} autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://gitlab.com/dono/skills.git" />}
            </Field>
          )}
          {source === 'folder' && (
            <Field label="Caminho da pasta" hint="Precisa estar dentro da sua pasta de usuário ou de um diretório autorizado em Configurações.">
              {(id) => <Input id={id} autoFocus value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="C:\Users\voce\skills\minha-skill" className="font-mono" />}
            </Field>
          )}
          {(source === 'zip' || source === 'skill-md') && (
            <div>
              <input ref={fileInput} type="file" className="sr-only" accept={source === 'zip' ? '.zip,application/zip' : '.md,text/markdown'} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  setFile(e.dataTransfer.files[0] ?? null);
                }}
                className="flex w-full flex-col items-center gap-2 rounded-lg border border-dashed border-border-strong px-6 py-8 text-sm text-muted transition-colors hover:border-accent hover:text-fg"
              >
                <Upload className="size-5" />
                {file ? (
                  <span className="text-fg">
                    {file.name} <span className="text-muted">· {bytes(file.size)}</span>
                  </span>
                ) : (
                  <span>{source === 'zip' ? 'Arraste um .zip ou clique para escolher (até 50 MB)' : 'Arraste um SKILL.md ou clique para escolher'}</span>
                )}
              </button>
            </div>
          )}
          {source === 'manual' && (
            <div className="space-y-3">
              <Field label="Nome" hint="Será normalizado para o padrão (minúsculas e hífens) no frontmatter.">
                {(id) => <Input id={id} autoFocus value={manual.name} maxLength={64} onChange={(e) => setManual({ ...manual, name: e.target.value })} placeholder="revisao-de-acessibilidade" />}
              </Field>
              <Field label="Descrição" hint="O que a Skill faz e quando a IA deve usá-la. Até 1024 caracteres.">
                {(id) => <Textarea id={id} rows={2} maxLength={1024} value={manual.description} onChange={(e) => setManual({ ...manual, description: e.target.value })} />}
              </Field>
              <Field label="Instruções (Markdown)">
                {(id) => <Textarea id={id} rows={6} className="font-mono text-[0.8125rem]" value={manual.body} onChange={(e) => setManual({ ...manual, body: e.target.value })} placeholder={'# Revisão de acessibilidade\n\n1. Verifique contraste…'} />}
              </Field>
            </div>
          )}
          {analyze.isPending && (source === 'github' || source === 'git') && <p className="flex items-center gap-2 text-sm text-muted"><Spinner className="size-3.5" />Baixando e analisando o repositório…</p>}
          <ErrorNote error={analyze.error} />
        </div>
      )}

      {step === 'review' && preview && !viewing && (
        <ul className="space-y-2">
          {preview.candidates.map((c) => (
            <CandidateRow key={c.root} c={c} checked={chosen.has(c.root)} onToggle={(v) => setChosen((s) => { const n = new Set(s); if (v) n.add(c.root); else n.delete(c.root); return n; })} onView={() => setViewing(c)} />
          ))}
        </ul>
      )}
      {step === 'review' && preview && viewing && <StagedViewer stagingId={preview.stagingId} candidate={viewing} onBack={() => setViewing(null)} />}

      {step === 'platforms' && (
        <div className="space-y-3">
          <PlatformPicker
            platforms={platforms.data ?? []}
            compat={aggregate(chosenCands)}
            selected={platformSel}
            onToggle={(id, on) => setPlatformSel((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; })}
          />
          {platformSel.size === 0 && <p className="text-sm text-muted">Sem plataforma selecionada, a Skill fica apenas na biblioteca geral.</p>}
          <ErrorNote error={commit.error} />
        </div>
      )}
    </Dialog>
  );
}

function CandidateRow({ c, checked, onToggle, onView }: { c: ImportCandidate; checked: boolean; onToggle: (v: boolean) => void; onView: () => void }) {
  const invalid = c.validation.errors.length > 0;
  const scripts = c.structure.scripts.length;
  return (
    <li className={cx('rounded-lg border bg-surface p-3', checked ? 'border-[color-mix(in_oklab,var(--accent)_45%,var(--border))]' : 'border-border')}>
      <div className="flex items-start gap-3">
        <Checkbox checked={checked} onChange={onToggle} label={`Importar ${c.name}`} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{c.name}</span>
            {c.version && <span className="text-2xs text-muted">v{c.version}</span>}
            {c.riskLevel === 'high' && <Badge tone="danger" icon={<ShieldAlert className="size-3" />}>Risco alto</Badge>}
            {c.riskLevel === 'medium' && <Badge tone="warn" icon={<ShieldAlert className="size-3" />}>Revisar</Badge>}
            {c.duplicateOf && <Badge tone="info">{c.duplicateOf.kind === 'identical' ? `Idêntica a ${c.duplicateOf.name}` : `Mesmo nome de ${c.duplicateOf.name}`}</Badge>}
            {invalid && <Badge tone="danger">Estrutura inválida</Badge>}
          </div>
          <p className="mt-0.5 line-clamp-2 text-[0.8125rem] text-muted">{c.description || 'Sem descrição'}</p>
          <p className="mt-1.5 text-2xs text-muted">
            {c.root ? <span className="font-mono">{c.root}/</span> : 'Raiz'} · {plural(c.fileCount, 'arquivo', 'arquivos')} · {bytes(c.totalBytes)}
            {scripts > 0 && ` · ${plural(scripts, 'script preservado', 'scripts preservados')} (não executados)`}
            {c.license && ` · Licença: ${c.license}`}
          </p>
          {(c.variants?.length ?? 0) > 0 && (
            <p className="mt-1 text-2xs text-muted" title={c.variants!.join('\n')}>
              Mesma Skill em mais {plural(c.variants!.length, 'pasta', 'pastas')} de outras IAs: entra na biblioteca uma vez só.
            </p>
          )}
          {(c.validation.errors.length > 0 || c.validation.warnings.length > 0 || c.risks.length > 0) && (
            <ul className="mt-2 space-y-1 text-[0.8125rem]">
              {c.validation.errors.map((e) => (
                <li key={e} className="flex gap-1.5 text-danger"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{e}</li>
              ))}
              {c.risks.slice(0, 4).map((r) => (
                <li key={r.rule + r.file} className={cx('flex gap-1.5', r.level === 'high' ? 'text-danger' : 'text-warn')}>
                  <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    {r.message} <span className="font-mono text-2xs opacity-80">{r.file}{r.line ? `:${r.line}` : ''}</span>
                  </span>
                </li>
              ))}
              {c.validation.warnings.map((w) => (
                <li key={w} className="flex gap-1.5 text-muted"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{w}</li>
              ))}
            </ul>
          )}
        </div>
        <Button size="sm" variant="ghost" onClick={onView}>
          Ver arquivos
        </Button>
      </div>
    </li>
  );
}

function StagedViewer({ stagingId, candidate, onBack }: { stagingId: string; candidate: ImportCandidate; onBack: () => void }) {
  const all = [...['SKILL.md'], ...candidate.structure.references, ...candidate.structure.scripts, ...candidate.structure.templates, ...candidate.structure.assets, ...candidate.structure.other];
  const [path, setPath] = useState(all[0]!);
  const file = useQuery({
    queryKey: ['staged', stagingId, candidate.root, path],
    queryFn: () => api.get<string>(`/import/staging/${stagingId}/file?root=${encodeURIComponent(candidate.root)}&path=${encodeURIComponent(path)}`),
  });
  return (
    <div className="space-y-3">
      <Button size="sm" variant="ghost" icon={<ArrowLeft className="size-3.5" />} onClick={onBack}>
        {candidate.name}
      </Button>
      <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
        <ul className="max-h-80 space-y-px overflow-y-auto text-[0.8125rem]">
          {all.map((p) => (
            <li key={p}>
              <button type="button" onClick={() => setPath(p)} className={cx('w-full truncate rounded px-2 py-1 text-left font-mono text-2xs', p === path ? 'bg-accent-soft text-accent-text' : 'text-muted hover:bg-hover hover:text-fg')}>
                {p}
              </button>
            </li>
          ))}
        </ul>
        <pre className="max-h-80 overflow-auto rounded-md border border-border bg-sunken p-3 font-mono text-2xs leading-relaxed whitespace-pre-wrap">{file.isLoading ? 'Carregando…' : file.error ? (file.error as Error).message : file.data}</pre>
      </div>
    </div>
  );
}
