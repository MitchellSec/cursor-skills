import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { zipSync } from 'fflate';
import type { CompatResult } from '@cursor/platform-adapters';
import {
  slugify,
  type ActivityEntry,
  type FileEntry,
  type ImportRequest,
  type Installation,
  type RiskFinding,
  type Skill,
  type SkillPatch,
  type SkillPlatformLink,
  type SkillVersion,
  type SourceType,
} from '@cursor/shared';
import {
  analyzeSkill,
  cloneGit,
  contentHashOf,
  downloadGitHub,
  extractZip,
  isIgnoredPath,
  isInside,
  manifestOf,
  normalizeRelPath,
  normalizedContentHash,
  parseGitHubUrl,
  parseSkillMd,
  readFolder,
  scanRisks,
  serializeSkillMd,
  skillMdKey,
  splitSkills,
  stripSingleRoot,
  type FileMap,
  type SkillAnalysis,
} from '@cursor/skill-engine';
import { BlobStore } from './blobs.ts';
import type { AgentConfig } from './config.ts';
import { j, tx, type Db } from './db.ts';
import { HttpError } from './errors.ts';
import { PlatformRegistry } from './platforms.ts';

const now = () => new Date().toISOString();
const MARKER = '.cursor-skill.json';

interface StagedCandidate {
  root: string;
  files: FileMap;
  analysis: SkillAnalysis;
}

interface Staging {
  id: string;
  createdAt: number;
  sourceType: SourceType;
  sourceUrl: string | null;
  repository: string | null;
  candidates: StagedCandidate[];
}

export interface ImportPreview {
  stagingId: string;
  sourceType: SourceType;
  sourceUrl: string | null;
  candidates: {
    root: string;
    name: string;
    slug: string;
    description: string;
    author: string | null;
    version: string | null;
    license: string | null;
    fileCount: number;
    totalBytes: number;
    structure: SkillAnalysis['structure'];
    dependencies: string[];
    validation: SkillAnalysis['validation'];
    riskLevel: Skill['riskLevel'];
    risks: RiskFinding[];
    duplicateOf: { id: string; name: string; kind: 'identical' | 'same-name' } | null;
    compat: Record<string, CompatResult>;
    /** Pastas com cópias da mesma Skill (uma por IA) agrupadas neste item. */
    variants: string[];
  }[];
}

export class Library {
  readonly blobs: BlobStore;
  private staging = new Map<string, Staging>();

  constructor(private db: Db, readonly config: AgentConfig, readonly platforms: PlatformRegistry) {
    this.blobs = new BlobStore(path.join(config.dataDir, 'blobs'));
  }

  /* ---------------------------------------------------------------- */
  /* Atividade                                                         */
  /* ---------------------------------------------------------------- */

  log(kind: string, message: string, skillId: string | null = null): void {
    this.db.prepare('INSERT INTO activity (at, kind, message, skill_id) VALUES (?, ?, ?, ?)').run(now(), kind, message.slice(0, 300), skillId);
    this.db.prepare('DELETE FROM activity WHERE id NOT IN (SELECT id FROM activity ORDER BY id DESC LIMIT 500)').run();
  }

  activity(limit = 30): ActivityEntry[] {
    return (this.db.prepare('SELECT id, at, kind, message, skill_id FROM activity ORDER BY id DESC LIMIT ?').all(limit) as {
      id: number; at: string; kind: string; message: string; skill_id: string | null;
    }[]).map((r) => ({ id: r.id, at: r.at, kind: r.kind, message: r.message, skillId: r.skill_id }));
  }

  /* ---------------------------------------------------------------- */
  /* Leitura                                                           */
  /* ---------------------------------------------------------------- */

  private rowToSkill(r: Record<string, unknown>): Skill {
    const id = r.id as string;
    const version = this.db.prepare('SELECT manifest FROM skill_versions WHERE skill_id = ? AND version_no = ?').get(id, r.current_version as number) as { manifest: string } | undefined;
    const platforms = (this.db.prepare('SELECT * FROM skill_platforms WHERE skill_id = ? ORDER BY platform_id').all(id) as Record<string, unknown>[]).map(
      (p): SkillPlatformLink => ({
        platformId: p.platform_id as string,
        status: p.status as SkillPlatformLink['status'],
        adaptedManifest: p.adapted_manifest ? j.parse<FileEntry[]>(p.adapted_manifest, []) : null,
        changes: j.parse<string[]>(p.changes, []),
        issues: j.parse<string[]>(p.issues, []),
        savedAt: p.saved_at as string,
      }),
    );
    const installations = (this.db.prepare('SELECT * FROM installations WHERE skill_id = ? ORDER BY installed_at').all(id) as Record<string, unknown>[]).map(
      (i): Installation => ({
        id: i.id as string,
        skillId: id,
        platformId: i.platform_id as string,
        scope: i.scope as Installation['scope'],
        projectId: (i.project_id as string) ?? null,
        path: i.path as string,
        versionNo: i.version_no as number,
        deviceId: i.device_id as string,
        installedAt: i.installed_at as string,
      }),
    );
    return {
      id,
      slug: r.slug as string,
      name: r.name as string,
      description: r.description as string,
      summary: (r.summary as string) ?? null,
      author: (r.author as string) ?? null,
      category: (r.category as string) ?? null,
      subcategory: (r.subcategory as string) ?? null,
      tags: j.parse<string[]>(r.tags, []),
      sourceType: r.source_type as SourceType,
      sourceUrl: (r.source_url as string) ?? null,
      repository: (r.repository as string) ?? null,
      version: (r.version as string) ?? null,
      license: (r.license as string) ?? null,
      dependencies: j.parse<string[]>(r.dependencies, []),
      favorite: Boolean(r.favorite),
      classifiedBy: (r.classified_by as Skill['classifiedBy']) ?? null,
      riskLevel: r.risk_level as Skill['riskLevel'],
      risks: j.parse<RiskFinding[]>(r.risks, []),
      contentHash: r.content_hash as string,
      currentVersion: r.current_version as number,
      files: version ? j.parse<FileEntry[]>(version.manifest, []) : [],
      platforms,
      installations,
      importedAt: r.imported_at as string,
      updatedAt: r.updated_at as string,
    };
  }

  list(): Skill[] {
    return (this.db.prepare('SELECT * FROM skills ORDER BY name COLLATE NOCASE').all() as Record<string, unknown>[]).map((r) => this.rowToSkill(r));
  }

  get(id: string): Skill {
    const r = this.db.prepare('SELECT * FROM skills WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!r) throw new HttpError(404, 'Skill não encontrada');
    return this.rowToSkill(r);
  }

  pendingAnalysis(): string[] {
    return (this.db.prepare('SELECT id FROM skills WHERE analyzed_hash IS NULL OR analyzed_hash != content_hash').all() as { id: string }[]).map((r) => r.id);
  }

  currentFiles(skill: Skill): FileMap {
    return this.blobs.load(skill.files);
  }

  readFile(id: string, rel: string, versionNo?: number): Buffer {
    const skill = this.get(id);
    const manifest = versionNo ? this.version(id, versionNo).files : skill.files;
    const p = normalizeRelPath(rel);
    const entry = manifest.find((f) => f.path === p);
    if (!entry) throw new HttpError(404, 'Arquivo não encontrado');
    return this.blobs.get(entry.hash);
  }

  /* ---------------------------------------------------------------- */
  /* Importação                                                        */
  /* ---------------------------------------------------------------- */

  private gcStaging(): void {
    const cutoff = Date.now() - 20 * 60_000;
    for (const [k, s] of this.staging) if (s.createdAt < cutoff) this.staging.delete(k);
  }

  /** Diretórios que o agente pode ler: a pasta do usuário e diretórios adicionados nas configurações. */
  authorizedRoots(): string[] {
    const extra = j.parse<string[]>(this.getSetting('authorizedDirs'), []);
    return [this.config.homeDir, ...extra];
  }

  assertAuthorizedPath(p: string): string {
    const abs = path.resolve(p);
    if (!this.authorizedRoots().some((root) => isInside(root, abs))) {
      throw new HttpError(403, 'Pasta fora dos diretórios autorizados. Adicione-a em Configurações › Segurança.');
    }
    if (isInside(this.config.dataDir, abs)) throw new HttpError(403, 'Não é possível importar a pasta de dados do Cursor');
    return abs;
  }

  async fetchSource(req: ImportRequest): Promise<{ files: FileMap; sourceType: SourceType; sourceUrl: string | null; repository: string | null; fallbackName: string }> {
    switch (req.type) {
      case 'github': {
        const ref = parseGitHubUrl(req.url);
        const files = await downloadGitHub(ref);
        const repository = `https://github.com/${ref.owner}/${ref.repo}`;
        return { files, sourceType: 'github', sourceUrl: req.url, repository, fallbackName: ref.subpath.split('/').pop() || ref.repo };
      }
      case 'git': {
        const files = await cloneGit(req.url);
        const name = req.url.replace(/\.git$/, '').split('/').pop() ?? 'skill';
        return { files, sourceType: 'git', sourceUrl: req.url, repository: req.url, fallbackName: name };
      }
      case 'folder': {
        const abs = this.assertAuthorizedPath(req.path);
        const files = await readFolder(abs);
        return { files, sourceType: 'folder', sourceUrl: abs, repository: null, fallbackName: path.basename(abs) };
      }
      case 'manual': {
        const slug = slugify(req.name) || 'nova-skill';
        const md = serializeSkillMd({ name: slug, description: req.description }, req.body || `# ${req.name}\n`);
        return { files: new Map([['SKILL.md', Buffer.from(md, 'utf8')]]), sourceType: 'manual', sourceUrl: null, repository: null, fallbackName: slug };
      }
    }
  }

  uploadToFiles(kind: 'zip' | 'skill-md', filename: string, body: Buffer): { files: FileMap; sourceType: SourceType; fallbackName: string } {
    const base = path.basename(filename).replace(/\.(zip|md)$/i, '') || 'skill';
    if (kind === 'zip') return { files: stripSingleRoot(extractZip(body)), sourceType: 'zip', fallbackName: base };
    if (body.byteLength > 2 * 1024 * 1024) throw new HttpError(413, 'SKILL.md grande demais');
    const parsed = parseSkillMd(body.toString('utf8'));
    const name = typeof parsed.frontmatter.name === 'string' ? parsed.frontmatter.name : base;
    return { files: new Map([['SKILL.md', body]]), sourceType: 'skill-md', fallbackName: name };
  }

  stage(input: { files: FileMap; sourceType: SourceType; sourceUrl: string | null; repository: string | null; fallbackName: string }): ImportPreview {
    this.gcStaging();
    const candidates = splitSkills(input.files, input.fallbackName);
    if (candidates.length === 0) throw new HttpError(422, 'Nenhum arquivo SKILL.md foi encontrado nesta origem');
    if (candidates.length > 200) throw new HttpError(422, 'A origem contém Skills demais (máximo 200 por importação)');
    const id = randomUUID();
    this.staging.set(id, { id, createdAt: Date.now(), sourceType: input.sourceType, sourceUrl: input.sourceUrl, repository: input.repository, candidates });
    const adapters = this.platforms.all();
    return {
      stagingId: id,
      sourceType: input.sourceType,
      sourceUrl: input.sourceUrl,
      candidates: candidates.map((c) => {
        const manifest = manifestOf(c.files);
        const hash = contentHashOf(manifest);
        const risk = scanRisks(c.files);
        const slug = slugify(c.analysis.name) || 'skill';
        const same = this.db.prepare('SELECT id, name FROM skills WHERE content_hash = ?').get(hash) as { id: string; name: string } | undefined;
        const sameName = same ? undefined : (this.db.prepare('SELECT id, name FROM skills WHERE slug = ?').get(slug) as { id: string; name: string } | undefined);
        return {
          root: c.root,
          name: c.analysis.name,
          slug,
          description: c.analysis.description,
          author: c.analysis.author,
          version: c.analysis.version,
          license: c.analysis.license,
          fileCount: manifest.length,
          totalBytes: manifest.reduce((a, f) => a + f.size, 0),
          structure: c.analysis.structure,
          dependencies: c.analysis.dependencies,
          validation: c.analysis.validation,
          riskLevel: risk.level,
          risks: risk.findings,
          duplicateOf: same ? { ...same, kind: 'identical' as const } : sameName ? { ...sameName, kind: 'same-name' as const } : null,
          compat: Object.fromEntries(adapters.map((a) => [a.id, a.check(c.files)])),
          variants: c.variants,
        };
      }),
    };
  }

  /** Lê um arquivo de uma pré-visualização (antes de salvar). */
  stagedFile(stagingId: string, root: string, rel: string): Buffer {
    const staged = this.staging.get(stagingId);
    if (!staged) throw new HttpError(410, 'A pré-visualização expirou');
    const cand = staged.candidates.find((c) => c.root === root);
    const buf = cand?.files.get(normalizeRelPath(rel));
    if (!buf) throw new HttpError(404, 'Arquivo não encontrado');
    return buf;
  }

  /** Salva as Skills escolhidas na biblioteca. Não instala nada. */
  commit(stagingId: string, roots: string[], platformIds: string[]): Skill[] {
    const staged = this.staging.get(stagingId);
    if (!staged) throw new HttpError(410, 'A pré-visualização expirou. Importe novamente.');
    const chosen = staged.candidates.filter((c) => roots.includes(c.root));
    if (chosen.length === 0) throw new HttpError(400, 'Nenhuma Skill selecionada');
    const saved: Skill[] = [];
    for (const c of chosen) {
      const manifest = this.blobs.putAll(c.files);
      const hash = contentHashOf(manifest);
      const existing = this.db.prepare('SELECT id FROM skills WHERE content_hash = ?').get(hash) as { id: string } | undefined;
      if (existing) {
        // Idêntica a uma Skill existente: apenas associa as plataformas pedidas.
        if (platformIds.length) this.saveToPlatforms(existing.id, platformIds);
        saved.push(this.get(existing.id));
        continue;
      }
      const id = randomUUID();
      let slug = slugify(c.analysis.name) || 'skill';
      for (let n = 2; this.db.prepare('SELECT 1 FROM skills WHERE slug = ?').get(slug); n++) slug = `${slugify(c.analysis.name) || 'skill'}-${n}`;
      const risk = scanRisks(c.files);
      let sourceUrl = staged.sourceUrl;
      if (staged.sourceType === 'github' && c.root && staged.repository) {
        sourceUrl = staged.sourceUrl?.includes('/tree/') ? `${staged.sourceUrl.replace(/\/+$/, '')}/${c.root}` : `${staged.repository}/tree/HEAD/${c.root}`;
      } else if (staged.sourceType === 'folder' && c.root && staged.sourceUrl) {
        sourceUrl = path.join(staged.sourceUrl, ...c.root.split('/'));
      }
      const t = now();
      tx(this.db, () => {
        this.db
          .prepare(
            `INSERT INTO skills (id, slug, name, description, author, tags, source_type, source_url, repository, version, license, dependencies, risk_level, risks, content_hash, current_version, imported_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          )
          .run(id, slug, c.analysis.name, c.analysis.description, c.analysis.author, j.str(c.analysis.tags), staged.sourceType, sourceUrl, staged.repository, c.analysis.version, c.analysis.license, j.str(c.analysis.dependencies), risk.level, j.str(risk.findings), hash, t, t);
        this.db.prepare('INSERT INTO skill_versions (skill_id, version_no, created_at, note, content_hash, manifest) VALUES (?, 1, ?, ?, ?, ?)').run(id, t, 'Importação original', hash, j.str(manifest));
      });
      this.log('import', `${c.analysis.name} importada (${staged.sourceType})`, id);
      if (platformIds.length) this.saveToPlatforms(id, platformIds);
      saved.push(this.get(id));
    }
    this.staging.delete(stagingId);
    return saved;
  }

  /* ---------------------------------------------------------------- */
  /* Salvamento por plataforma                                         */
  /* ---------------------------------------------------------------- */

  compat(id: string): Record<string, CompatResult & { adaptedPreview: string | null }> {
    const skill = this.get(id);
    const files = this.currentFiles(skill);
    const out: Record<string, CompatResult & { adaptedPreview: string | null }> = {};
    for (const a of this.platforms.all()) {
      const r = a.adapt(files, skill.slug);
      out[a.id] = { status: r.status, issues: r.issues, changes: r.changes, adaptedPreview: r.files ? (r.files.get('SKILL.md')?.toString('utf8').slice(0, 4000) ?? null) : null };
    }
    return out;
  }

  /**
   * Associa a Skill às plataformas. O original nunca é alterado: quando a plataforma exige
   * adaptação, é gravada uma cópia derivada; se o resultado for idêntico ao de outra plataforma,
   * os blobs são compartilhados (armazenamento por hash).
   */
  saveToPlatforms(id: string, platformIds: string[]): Skill {
    const skill = this.get(id);
    const files = this.currentFiles(skill);
    const t = now();
    const names: string[] = [];
    tx(this.db, () => {
      for (const pid of platformIds) {
        const adapter = this.platforms.get(pid);
        const r = adapter.adapt(files, skill.slug);
        if (r.status === 'incompatible') {
          this.db.prepare('INSERT OR REPLACE INTO skill_platforms (skill_id, platform_id, status, adapted_manifest, changes, issues, saved_at) VALUES (?, ?, ?, NULL, ?, ?, ?)').run(id, pid, r.status, j.str([]), j.str(r.issues), t);
          continue;
        }
        let adapted: FileEntry[] | null = r.files ? this.blobs.putAll(r.files) : null;
        if (adapted && contentHashOf(adapted) === skill.contentHash) adapted = null;
        this.db
          .prepare('INSERT OR REPLACE INTO skill_platforms (skill_id, platform_id, status, adapted_manifest, changes, issues, saved_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(id, pid, r.status, adapted ? j.str(adapted) : null, j.str(r.changes), j.str(r.issues), t);
        names.push(adapter.name);
      }
    });
    if (names.length) this.log('save', `${skill.name} salva para ${names.join(', ')}`, id);
    return this.get(id);
  }

  removeFromPlatform(id: string, platformId: string): Skill {
    const skill = this.get(id);
    if (skill.installations.some((i) => i.platformId === platformId)) {
      throw new HttpError(409, 'Desinstale a Skill desta plataforma antes de removê-la da biblioteca da plataforma');
    }
    this.db.prepare('DELETE FROM skill_platforms WHERE skill_id = ? AND platform_id = ?').run(id, platformId);
    return this.get(id);
  }

  /* ---------------------------------------------------------------- */
  /* Edição, versões e metadados                                       */
  /* ---------------------------------------------------------------- */

  patch(id: string, p: SkillPatch): Skill {
    const skill = this.get(id);
    const sets: string[] = [];
    const vals: (string | number | null)[] = [];
    const map: [keyof SkillPatch, string, (v: unknown) => string | number | null][] = [
      ['name', 'name', (v) => v as string],
      ['description', 'description', (v) => v as string],
      ['author', 'author', (v) => (v as string | null) ?? null],
      ['category', 'category', (v) => (v as string | null) || null],
      ['subcategory', 'subcategory', (v) => (v as string | null) || null],
      ['tags', 'tags', (v) => j.str([...new Set((v as string[]).map((t) => t.toLowerCase()))])],
      ['favorite', 'favorite', (v) => (v ? 1 : 0)],
      ['license', 'license', (v) => (v as string | null) ?? null],
      ['version', 'version', (v) => (v as string | null) ?? null],
    ];
    for (const [key, col, conv] of map) {
      if (p[key] !== undefined) {
        sets.push(`${col} = ?`);
        vals.push(conv(p[key]));
      }
    }
    if (p.category !== undefined || p.subcategory !== undefined || p.tags !== undefined) sets.push(`classified_by = 'user'`);
    if (!sets.length) return skill;
    sets.push('updated_at = ?');
    vals.push(now());
    this.db.prepare(`UPDATE skills SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
    if (p.favorite === undefined || Object.keys(p).length > 1) this.log('edit', `Metadados de ${skill.name} atualizados`, id);
    return this.get(id);
  }

  versions(id: string): SkillVersion[] {
    this.get(id);
    return (this.db.prepare('SELECT * FROM skill_versions WHERE skill_id = ? ORDER BY version_no DESC').all(id) as Record<string, unknown>[]).map((v) => ({
      versionNo: v.version_no as number,
      createdAt: v.created_at as string,
      note: v.note as string,
      contentHash: v.content_hash as string,
      files: j.parse<FileEntry[]>(v.manifest, []),
    }));
  }

  version(id: string, versionNo: number): SkillVersion {
    const v = this.versions(id).find((x) => x.versionNo === versionNo);
    if (!v) throw new HttpError(404, 'Versão não encontrada');
    return v;
  }

  /** Cria uma nova versão a partir de um conjunto de arquivos. Versões anteriores ficam preservadas. */
  private newVersion(skill: Skill, files: FileMap, note: string): Skill {
    const manifest = this.blobs.putAll(files);
    const hash = contentHashOf(manifest);
    if (hash === skill.contentHash) return skill;
    const next = skill.currentVersion + 1;
    const maxNo = (this.db.prepare('SELECT MAX(version_no) AS m FROM skill_versions WHERE skill_id = ?').get(skill.id) as { m: number }).m;
    const versionNo = Math.max(next, maxNo + 1);
    const analysis = analyzeSkill(files, skill.slug);
    const risk = scanRisks(files);
    const t = now();
    tx(this.db, () => {
      this.db.prepare('INSERT INTO skill_versions (skill_id, version_no, created_at, note, content_hash, manifest) VALUES (?, ?, ?, ?, ?, ?)').run(skill.id, versionNo, t, note.slice(0, 200), hash, j.str(manifest));
      this.db
        .prepare('UPDATE skills SET current_version = ?, content_hash = ?, description = ?, dependencies = ?, risk_level = ?, risks = ?, updated_at = ? WHERE id = ?')
        .run(versionNo, hash, analysis.description || skill.description, j.str(analysis.dependencies), risk.level, j.str(risk.findings), t, skill.id);
    });
    // Versões por plataforma derivam do original: recalcula as associações existentes.
    const pids = skill.platforms.map((p) => p.platformId);
    if (pids.length) this.saveToPlatforms(skill.id, pids);
    return this.get(skill.id);
  }

  writeFile(id: string, rel: string, content: string, note?: string): Skill {
    const skill = this.get(id);
    const p = normalizeRelPath(rel);
    const files = this.currentFiles(skill);
    files.set(p, Buffer.from(content, 'utf8'));
    const updated = this.newVersion(skill, files, note || `Edição de ${p}`);
    if (updated.currentVersion !== skill.currentVersion) this.log('edit', `${skill.name}: ${p} editado (v${updated.currentVersion})`, id);
    return updated;
  }

  deleteFile(id: string, rel: string): Skill {
    const skill = this.get(id);
    const p = normalizeRelPath(rel);
    if (p === skillMdKey(this.currentFiles(skill))) throw new HttpError(400, 'O SKILL.md não pode ser removido');
    const files = this.currentFiles(skill);
    if (!files.delete(p)) throw new HttpError(404, 'Arquivo não encontrado');
    return this.newVersion(skill, files, `Remoção de ${p}`);
  }

  restore(id: string, versionNo: number): Skill {
    const skill = this.get(id);
    const v = this.version(id, versionNo);
    const updated = this.newVersion(skill, this.blobs.load(v.files), `Restaurada a partir da v${versionNo}`);
    this.log('restore', `${skill.name} restaurada para o conteúdo da v${versionNo}`, id);
    return updated;
  }

  duplicate(id: string): Skill {
    const skill = this.get(id);
    const files = this.currentFiles(skill);
    const newId = randomUUID();
    let slug = `${skill.slug}-copia`;
    for (let n = 2; this.db.prepare('SELECT 1 FROM skills WHERE slug = ?').get(slug); n++) slug = `${skill.slug}-copia-${n}`;
    // Ajusta o name do frontmatter para não colidir com a original ao instalar.
    const key = skillMdKey(files);
    if (key) {
      const parsed = parseSkillMd(files.get(key)!.toString('utf8'));
      if (parsed.hasFrontmatter && !parsed.error) files.set(key, Buffer.from(serializeSkillMd({ ...parsed.frontmatter, name: slug }, parsed.body)));
    }
    const manifest = this.blobs.putAll(files);
    const hash = contentHashOf(manifest);
    const t = now();
    tx(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO skills (id, slug, name, description, summary, author, category, subcategory, tags, source_type, source_url, repository, version, license, dependencies, classified_by, analyzed_hash, risk_level, risks, content_hash, current_version, imported_at, updated_at)
           SELECT ?, ?, name || ' (cópia)', description, summary, author, category, subcategory, tags, 'manual', source_url, repository, version, license, dependencies, classified_by, ?, risk_level, risks, ?, 1, ?, ? FROM skills WHERE id = ?`,
        )
        .run(newId, slug, hash, hash, t, t, id);
      this.db.prepare('INSERT INTO skill_versions (skill_id, version_no, created_at, note, content_hash, manifest) VALUES (?, 1, ?, ?, ?, ?)').run(newId, t, `Duplicada de ${skill.name}`, hash, j.str(manifest));
    });
    this.log('duplicate', `${skill.name} duplicada`, newId);
    return this.get(newId);
  }

  exportZip(ids: string[], variant: 'original' | string = 'original'): Buffer {
    const entries: Record<string, Uint8Array> = {};
    for (const id of ids) {
      const skill = this.get(id);
      let manifest = skill.files;
      if (variant !== 'original') {
        const link = skill.platforms.find((p) => p.platformId === variant);
        if (link?.adaptedManifest) manifest = link.adaptedManifest;
      }
      for (const f of manifest) entries[`${skill.slug}/${f.path}`] = this.blobs.get(f.hash);
    }
    return Buffer.from(zipSync(entries, { level: 6 }));
  }

  /** Exportação completa: banco de dados (JSON) + arquivos de todas as versões. */
  exportAll(): Buffer {
    const entries: Record<string, Uint8Array> = {};
    const skills = this.list();
    const versions: Record<string, SkillVersion[]> = {};
    const hashes = new Set<string>();
    for (const s of skills) {
      versions[s.id] = this.versions(s.id);
      for (const v of versions[s.id]!) v.files.forEach((f) => hashes.add(f.hash));
      for (const p of s.platforms) p.adaptedManifest?.forEach((f) => hashes.add(f.hash));
    }
    entries['library.json'] = Buffer.from(JSON.stringify({ format: 'cursor-library', version: 1, exportedAt: now(), skills, versions }, null, 2));
    for (const h of hashes) entries[`blobs/${h}`] = this.blobs.get(h);
    return Buffer.from(zipSync(entries, { level: 6 }));
  }

  async remove(id: string): Promise<void> {
    const skill = this.get(id);
    if (skill.installations.length) {
      throw new HttpError(409, `Desinstale ${skill.name} das plataformas antes de excluir (${skill.installations.length} instalação(ões))`);
    }
    // Backup antes de excluir: um ZIP com todas as versões.
    const backupDir = path.join(this.config.dataDir, 'backups');
    const entries: Record<string, Uint8Array> = {};
    for (const v of this.versions(id)) for (const f of v.files) entries[`v${v.versionNo}/${f.path}`] = this.blobs.get(f.hash);
    fs.writeFileSync(path.join(backupDir, `${stamp()}-excluida-${skill.slug}.zip`), zipSync(entries));
    this.db.prepare('DELETE FROM skills WHERE id = ?').run(id);
    this.db.prepare('INSERT OR REPLACE INTO deletions (skill_id, at) VALUES (?, ?)').run(id, now());
    this.log('delete', `${skill.name} excluída da biblioteca (backup salvo)`, null);
  }

  /** Busca a origem novamente e informa se o conteúdo mudou. */
  async checkUpdate(id: string): Promise<{ available: boolean; reason: string }> {
    const skill = this.get(id);
    if (!skill.sourceUrl || !['github', 'git', 'folder'].includes(skill.sourceType)) return { available: false, reason: 'Origem sem atualização automática' };
    const fetched = await this.fetchSource(
      skill.sourceType === 'folder' ? { type: 'folder', path: skill.sourceUrl } : skill.sourceType === 'github' ? { type: 'github', url: skill.sourceUrl } : { type: 'git', url: skill.sourceUrl },
    );
    const cands = splitSkills(fetched.files, skill.slug);
    const match = cands.find((c) => slugify(c.analysis.name) === skill.slug) ?? (cands.length === 1 ? cands[0] : undefined);
    if (!match) return { available: false, reason: 'A Skill não foi encontrada na origem' };
    const first = this.versions(id).at(-1)!;
    const hash = contentHashOf(manifestOf(match.files));
    const known = this.versions(id).some((v) => v.contentHash === hash);
    if (known) return { available: false, reason: hash === first.contentHash ? 'Sem alterações na origem' : 'Conteúdo da origem já está no histórico' };
    this.staging.set(`update:${id}`, { id: `update:${id}`, createdAt: Date.now(), sourceType: skill.sourceType, sourceUrl: skill.sourceUrl, repository: skill.repository, candidates: [match] });
    return { available: true, reason: 'A origem tem conteúdo novo' };
  }

  applyUpdate(id: string): Skill {
    const staged = this.staging.get(`update:${id}`);
    if (!staged?.candidates[0]) throw new HttpError(410, 'Verifique a atualização novamente');
    const skill = this.get(id);
    const updated = this.newVersion(skill, staged.candidates[0].files, 'Atualização da origem');
    this.staging.delete(`update:${id}`);
    this.log('update', `${skill.name} atualizada a partir da origem (v${updated.currentVersion})`, id);
    return updated;
  }

  /* ---------------------------------------------------------------- */
  /* Instalação                                                        */
  /* ---------------------------------------------------------------- */

  private targetDir(platformId: string, slug: string, scope: 'user' | 'project', projectId: string | null): string {
    const adapter = this.platforms.get(platformId);
    let base: string | null;
    if (scope === 'project') {
      if (!projectId) throw new HttpError(400, 'Projeto não informado');
      const proj = this.db.prepare('SELECT path FROM projects WHERE id = ?').get(projectId) as { path: string } | undefined;
      if (!proj) throw new HttpError(404, 'Projeto não encontrado');
      const rel = adapter.projectSkillsDir();
      if (!rel) throw new HttpError(400, `${adapter.name} não tem diretório de Skills por projeto`);
      base = path.join(proj.path, ...rel.split('/'));
    } else {
      base = adapter.userSkillsDir(this.config.homeDir);
    }
    if (!base) throw new HttpError(400, 'Diretório de instalação desconhecido');
    return path.join(base, slug);
  }

  private readMarker(dir: string): { skillId: string; contentHash: string } | null {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8')) as { skillId: string; contentHash: string };
    } catch {
      return null;
    }
  }

  private backupDir(dir: string, label: string): string {
    const dest = path.join(this.config.dataDir, 'backups', `${stamp()}-${label}`);
    fs.cpSync(dir, dest, { recursive: true, verbatimSymlinks: true });
    return dest;
  }

  install(id: string, platformId: string, scope: 'user' | 'project', projectId: string | null, confirmOverwrite: boolean): Skill {
    const skill = this.get(id);
    const link = skill.platforms.find((p) => p.platformId === platformId);
    if (!link) throw new HttpError(409, 'Salve a Skill para esta plataforma antes de instalar');
    if (link.status === 'incompatible') throw new HttpError(409, 'A Skill não é compatível com esta plataforma');
    const manifest = link.adaptedManifest ?? skill.files;
    const target = this.targetDir(platformId, skill.slug, scope, projectId);
    const marker = this.readMarker(target);
    if (fs.existsSync(target)) {
      // Pasta com conteúdo idêntico (ex.: a Skill foi importada desta mesma pasta) é tratada como nossa.
      const ours = marker?.skillId === skill.id || dirContentHash(target) === normalizedContentHash(this.blobs.load(manifest));
      if (!ours && !confirmOverwrite) {
        throw new HttpError(409, `Já existe uma pasta "${skill.slug}" em ${path.dirname(target)} que não foi instalada pelo Cursor. Confirme para substituí-la (um backup será criado).`, { code: 'OVERWRITE_REQUIRED' });
      }
      this.backupDir(target, `${platformId}-${skill.slug}`);
    }
    // Escreve em uma pasta temporária ao lado e troca no final.
    const tmp = `${target}.cursor-tmp-${process.pid}`;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    try {
      for (const f of manifest) {
        const dest = path.join(tmp, ...normalizeRelPath(f.path).split('/'));
        if (!isInside(tmp, dest)) throw new HttpError(400, 'Caminho inválido no manifesto');
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, this.blobs.get(f.hash));
      }
      fs.writeFileSync(path.join(tmp, MARKER), JSON.stringify({ skillId: skill.id, slug: skill.slug, version: skill.currentVersion, contentHash: contentHashOf(manifest), installedBy: 'cursor', installedAt: now() }, null, 2));
      fs.rmSync(target, { recursive: true, force: true });
      fs.renameSync(tmp, target);
    } catch (err) {
      fs.rmSync(tmp, { recursive: true, force: true });
      throw err;
    }
    this.db.prepare('DELETE FROM installations WHERE platform_id = ? AND path = ?').run(platformId, target);
    this.db
      .prepare('INSERT INTO installations (id, skill_id, platform_id, scope, project_id, path, version_no, device_id, installed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), id, platformId, scope, projectId, target, skill.currentVersion, this.config.deviceId, now());
    this.log('install', `${skill.name} instalada em ${this.platforms.get(platformId).name}`, id);
    return this.get(id);
  }

  /** Remove somente a pasta instalada pelo Cursor; nada mais na configuração da plataforma é tocado. */
  uninstall(id: string, installationId: string): Skill {
    const skill = this.get(id);
    const inst = skill.installations.find((i) => i.id === installationId);
    if (!inst) throw new HttpError(404, 'Instalação não encontrada');
    const marker = this.readMarker(inst.path);
    if (fs.existsSync(inst.path)) {
      if (marker?.skillId !== skill.id) {
        throw new HttpError(409, 'A pasta instalada foi alterada fora do Cursor (marcador ausente). Remova-a manualmente para evitar perda de dados.');
      }
      this.backupDir(inst.path, `desinstalada-${inst.platformId}-${skill.slug}`);
      fs.rmSync(inst.path, { recursive: true, force: true });
    }
    this.db.prepare('DELETE FROM installations WHERE id = ?').run(installationId);
    this.log('uninstall', `${skill.name} removida de ${this.platforms.get(inst.platformId).name}`, id);
    return this.get(id);
  }

  private normalizedCache = new Map<string, string>(); // hash exato da versão -> hash normalizado

  /** Mapa hash normalizado -> skillId, cobrindo todas as versões e cópias adaptadas. */
  private normalizedIndex(): Map<string, string> {
    const index = new Map<string, string>();
    const add = (skillId: string, exact: string, manifest: FileEntry[]) => {
      let norm = this.normalizedCache.get(exact);
      if (!norm) {
        norm = normalizedContentHash(this.blobs.load(manifest));
        this.normalizedCache.set(exact, norm);
      }
      if (!index.has(norm)) index.set(norm, skillId);
    };
    const versions = this.db.prepare('SELECT skill_id, content_hash, manifest FROM skill_versions').all() as { skill_id: string; content_hash: string; manifest: string }[];
    for (const v of versions) add(v.skill_id, v.content_hash, j.parse<FileEntry[]>(v.manifest, []));
    const adapted = this.db.prepare('SELECT skill_id, adapted_manifest FROM skill_platforms WHERE adapted_manifest IS NOT NULL').all() as { skill_id: string; adapted_manifest: string }[];
    for (const a of adapted) {
      const m = j.parse<FileEntry[]>(a.adapted_manifest, []);
      add(a.skill_id, contentHashOf(m), m);
    }
    return index;
  }

  /** Skills presentes nos diretórios da plataforma (instaladas pelo Cursor ou não). */
  scanInstalled(platformId: string): { slug: string; name: string; description: string; path: string; managed: boolean; skillId: string | null; outdated: boolean; inLibrary: string | null }[] {
    const adapter = this.platforms.get(platformId);
    const dirs = [adapter.userSkillsDir(this.config.homeDir), ...adapter.legacyDirs(this.config.homeDir)].filter((d): d is string => Boolean(d));
    const out: ReturnType<Library['scanInstalled']> = [];
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) continue;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
        const skillDir = path.join(dir, entry.name);
        const mdName = ['SKILL.md', 'skill.md', 'Skill.md'].find((n) => fs.existsSync(path.join(skillDir, n)));
        if (!mdName) continue;
        let name = entry.name;
        let description = '';
        try {
          const parsed = parseSkillMd(fs.readFileSync(path.join(skillDir, mdName), 'utf8').slice(0, 20000));
          if (typeof parsed.frontmatter.name === 'string') name = parsed.frontmatter.name;
          if (typeof parsed.frontmatter.description === 'string') description = parsed.frontmatter.description;
        } catch {
          /* ignora */
        }
        const marker = this.readMarker(skillDir);
        const row = marker ? (this.db.prepare('SELECT id, content_hash FROM skills WHERE id = ?').get(marker.skillId) as { id: string; content_hash: string } | undefined) : undefined;
        const link = row ? this.get(row.id).platforms.find((p) => p.platformId === platformId) : undefined;
        const expectedHash = link?.adaptedManifest ? contentHashOf(link.adaptedManifest) : row?.content_hash;
        // Não gerenciada: verifica se o mesmo conteúdo já está na biblioteca (qualquer versão).
        let inLibrary: string | null = row?.id ?? null;
        if (!row) {
          const h = dirContentHash(skillDir);
          inLibrary = h ? (this.normalizedIndex().get(h) ?? null) : null;
        }
        out.push({ slug: entry.name, name, description, path: skillDir, managed: Boolean(row), skillId: row?.id ?? null, outdated: Boolean(row && marker && expectedHash && marker.contentHash !== expectedHash), inLibrary });
      }
    }
    return out;
  }

  /* ---------------------------------------------------------------- */
  /* Configurações                                                     */
  /* ---------------------------------------------------------------- */

  getSetting(key: string): string | null {
    const r = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return r?.value ?? null;
  }

  setSetting(key: string, value: unknown): void {
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, j.str(value));
  }

  storageUsage(): { blobs: number; bytes: number; backups: number; backupBytes: number } {
    const sum = (dir: string): { n: number; b: number } => {
      let n = 0;
      let b = 0;
      if (!fs.existsSync(dir)) return { n, b };
      for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
        if (e.isFile()) {
          n++;
          b += fs.statSync(path.join(e.parentPath, e.name)).size;
        }
      }
      return { n, b };
    };
    const blobs = sum(path.join(this.config.dataDir, 'blobs'));
    const backups = sum(path.join(this.config.dataDir, 'backups'));
    return { blobs: blobs.n, bytes: blobs.b, backups: backups.n, backupBytes: backups.b };
  }
}

/** Hash normalizado (fins de linha) de uma pasta instalada, sem o marcador do Cursor. null se exceder limites. */
function dirContentHash(dir: string): string | null {
  const files: FileMap = new Map();
  let total = 0;
  const walk = (d: string, depth: number): boolean => {
    if (depth > 12) return true;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name);
      const rel = path.relative(dir, abs).split(path.sep).join('/');
      if (rel === MARKER || isIgnoredPath(rel) || e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (!walk(abs, depth + 1)) return false;
      } else if (e.isFile()) {
        const buf = fs.readFileSync(abs);
        total += buf.byteLength;
        if (files.size > 2000 || total > 50 * 1024 * 1024) return false;
        files.set(rel, buf);
      }
    }
    return true;
  };
  try {
    return walk(dir, 0) ? normalizedContentHash(files) : null;
  } catch {
    return null;
  }
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}
