import { AlertTriangle, CheckCircle2, Download, FileText, FolderArchive, Lightbulb, Plus, Save, X } from 'lucide-react';
import { COMPAT_LABEL } from '@cursor/shared';
import type { PlatformInfo } from '@/lib/types';
import { bytes, cx, plural } from '@/lib/format';
import { Badge, Button, Checkbox, ErrorNote, Field, Input, Select, Spinner, Textarea } from '../ui';
import { COMPAT_TONE } from '../platform';
import { categoryOf, type MapSkill, type PackagePreview } from './model';

export interface PackageSettings {
  platformId: string;
  format: 'md' | 'zip';
  includeReferences: boolean;
  name: string;
  description: string;
}

export function PackagePanel({
  selectedSkills,
  onRemove,
  onAdd,
  settings,
  setSettings,
  platforms,
  preview,
  previewLoading,
  previewError,
  onDownload,
  downloading,
  downloadError,
  onSaveCollection,
  activeCollectionName,
}: {
  selectedSkills: MapSkill[];
  onRemove: (id: string) => void;
  onAdd: (id: string) => void;
  settings: PackageSettings;
  setSettings: (s: PackageSettings) => void;
  platforms: PlatformInfo[];
  preview: PackagePreview | undefined;
  previewLoading: boolean;
  previewError: unknown;
  onDownload: () => void;
  downloading: boolean;
  downloadError: unknown;
  onSaveCollection: () => void;
  activeCollectionName: string | null;
}) {
  const count = selectedSkills.length;
  const byId = new Map(preview?.skills.map((s) => [s.id, s]) ?? []);
  const categories = [...new Set(selectedSkills.map(categoryOf))];
  const incompatible = preview?.skills.filter((s) => s.status === 'incompatible').length ?? 0;

  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-border px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[0.95rem] font-semibold">Pacote de Skills</h2>
          <Badge tone={count ? 'accent' : 'neutral'}>{plural(count, 'Skill', 'Skills')}</Badge>
        </div>
        {activeCollectionName && <p className="mt-0.5 text-2xs text-muted">Coleção aberta: {activeCollectionName}</p>}
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 text-[0.8125rem]">
        {count === 0 ? (
          <p className="text-muted">Clique nas Skills do mapa ou marque-as na lista para montar um pacote. Ao clicar em uma categoria, você pode selecionar todas as Skills dela.</p>
        ) : (
          <ul className="space-y-1">
            {selectedSkills.map((s) => {
              const p = byId.get(s.id);
              return (
                <li key={s.id} className="rounded-md border border-border px-2.5 py-2">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
                    {p && <span className={cx('shrink-0 text-2xs', COMPAT_TONE[p.status] === 'ok' ? 'text-ok' : COMPAT_TONE[p.status] === 'danger' ? 'text-danger' : COMPAT_TONE[p.status] === 'warn' ? 'text-warn' : 'text-muted')}>{COMPAT_LABEL[p.status]}</span>}
                    <button type="button" onClick={() => onRemove(s.id)} aria-label={`Remover ${s.name} do pacote`} className="rounded p-0.5 text-muted hover:bg-hover hover:text-fg">
                      <X className="size-3.5" />
                    </button>
                  </div>
                  {p && (p.changes.length > 0 || p.issues.length > 0) && (
                    <ul className="mt-1 space-y-0.5 text-2xs text-muted">
                      {p.changes.map((c) => <li key={c}>Adaptação: {c}</li>)}
                      {p.issues.map((c) => <li key={c} className={p.status === 'incompatible' ? 'text-danger' : ''}>{c}</li>)}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <Field label="IA de destino">
          {(id) => (
            <Select id={id} value={settings.platformId} onChange={(e) => setSettings({ ...settings, platformId: e.target.value })}>
              {platforms.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              <option value="universal">Universal (Agent Skills)</option>
            </Select>
          )}
        </Field>

        <div>
          <p className="mb-1.5 text-[0.8125rem] font-medium">Formato</p>
          <div role="radiogroup" aria-label="Formato de exportação" className="grid grid-cols-2 gap-2">
            {[
              { id: 'zip' as const, title: 'Pacote completo', sub: '.zip com arquivos, scripts e instruções', icon: FolderArchive },
              { id: 'md' as const, title: 'Markdown único', sub: '.md com todas as instruções', icon: FileText },
            ].map((f) => (
              <button key={f.id} type="button" role="radio" aria-checked={settings.format === f.id} onClick={() => setSettings({ ...settings, format: f.id })} className={cx('rounded-md border px-2.5 py-2 text-left', settings.format === f.id ? 'border-accent bg-accent-soft' : 'border-border hover:bg-hover')}>
                <f.icon className="mb-1 size-4 text-muted" />
                <span className="block font-medium">{f.title}</span>
                <span className="block text-2xs leading-snug text-muted">{f.sub}</span>
              </button>
            ))}
          </div>
          {settings.format === 'md' && (
            <label className="mt-2 flex items-center gap-2 text-muted">
              <Checkbox checked={settings.includeReferences} onChange={(v) => setSettings({ ...settings, includeReferences: v })} label="Incluir referências em Markdown" />
              Incluir arquivos de referência (.md) no documento
            </label>
          )}
        </div>

        <Field label="Nome do pacote" hint="Usado no arquivo, ex.: cursor-frontend-claude.zip">
          {(id) => <Input id={id} value={settings.name} onChange={(e) => setSettings({ ...settings, name: e.target.value })} placeholder={categories.slice(0, 2).join(' ') || 'Frontend'} maxLength={80} />}
        </Field>
        <Field label="Descrição (opcional)">
          {(id) => <Textarea id={id} rows={2} value={settings.description} onChange={(e) => setSettings({ ...settings, description: e.target.value })} maxLength={500} />}
        </Field>

        {count > 0 && (
          <dl className="divide-y divide-border rounded-md border border-border">
            <div className="flex justify-between gap-3 px-2.5 py-1.5"><dt className="text-muted">Categorias</dt><dd className="text-right">{categories.join(', ')}</dd></div>
            <div className="flex justify-between gap-3 px-2.5 py-1.5">
              <dt className="text-muted">Compatibilidade</dt>
              <dd>{previewLoading && !preview ? '…' : incompatible ? <span className="text-danger">{incompatible} incompatível(is)</span> : <span className="text-ok">Todas utilizáveis</span>}</dd>
            </div>
            <div className="flex justify-between gap-3 px-2.5 py-1.5"><dt className="text-muted">Tamanho estimado</dt><dd className="tabular">{preview ? bytes(preview.estimatedBytes) : '…'}</dd></div>
            <div className="px-2.5 py-1.5">
              <dt className="text-muted">Dependências</dt>
              <dd className="mt-0.5">{preview ? (preview.dependencies.length ? preview.dependencies.join(', ') : <span className="inline-flex items-center gap-1 text-ok"><CheckCircle2 className="size-3.5" />Nenhuma declarada</span>) : '…'}</dd>
            </div>
          </dl>
        )}

        {preview && preview.conflicts.length > 0 && (
          <div>
            <p className="mb-1 flex items-center gap-1.5 font-medium"><AlertTriangle className="size-3.5 text-warn" />Possíveis conflitos e avisos</p>
            <ul className="list-disc space-y-0.5 pl-5 text-2xs text-muted">{preview.conflicts.map((c) => <li key={c}>{c}</li>)}</ul>
          </div>
        )}

        {preview && preview.recommendations.length > 0 && (
          <div>
            <p className="mb-1 flex items-center gap-1.5 font-medium"><Lightbulb className="size-3.5 text-accent-text" />Combinam com a seleção</p>
            <ul className="space-y-1">
              {preview.recommendations.map((r) => (
                <li key={r.skillId} className="flex items-start gap-2 rounded-md border border-border px-2.5 py-1.5">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{r.name} <Badge tone={r.kind === 'confirmed' ? 'ok' : 'neutral'}>{r.kind === 'confirmed' ? 'Confirmada' : 'Sugerida'}</Badge></span>
                    <span className="block truncate text-2xs text-muted" title={r.reasons.join('; ')}>{r.reasons[0]}</span>
                  </span>
                  <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => onAdd(r.skillId)}>Adicionar</Button>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-2xs text-muted">Sugestões por regras locais (nomes, tags e textos). Nada é adicionado sem você clicar.</p>
          </div>
        )}
        {previewLoading && count > 0 && !preview && <Spinner />}
        <ErrorNote error={previewError ?? downloadError} />
      </div>

      <footer className="flex gap-2 border-t border-border p-3">
        <Button variant="primary" className="flex-1" icon={<Download className="size-4" />} disabled={count === 0} loading={downloading} onClick={onDownload}>
          Baixar pacote (.{settings.format})
        </Button>
        <Button icon={<Save className="size-3.5" />} disabled={count === 0} onClick={onSaveCollection} title="Salvar como coleção" aria-label="Salvar como coleção">
          Coleção
        </Button>
      </footer>
    </div>
  );
}
