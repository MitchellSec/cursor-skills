import { randomUUID } from 'node:crypto';
import { computeRelations, recommendForSelection, type Conflict, type Relation } from '@cursor/ai-engine';
import { BUILTIN_ADAPTERS } from '@cursor/platform-adapters';
import type { CompatStatus } from '@cursor/shared';
import { buildBundle, estimateBundleBytes, parseSkillMd, skillMdKey, type BundleFormat, type BundleSkill } from '@cursor/skill-engine';
import { j, type Db } from './db.ts';
import { HttpError } from './errors.ts';
import type { Library } from './library.ts';

/*
 * Skill Map: relações entre Skills, prévia e geração de pacotes, coleções.
 * As relações são calculadas uma vez por estado da biblioteca (cache por hash de conteúdo),
 * nunca enquanto o usuário navega pelo mapa.
 */

export interface Collection {
  id: string;
  name: string;
  description: string;
  skillIds: string[];
  platformId: string;
  format: BundleFormat;
  includeReferences: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MapData {
  skills: {
    id: string;
    name: string;
    slug: string;
    summary: string | null;
    description: string;
    category: string | null;
    subcategory: string | null;
    tags: string[];
    classifiedBy: string | null;
    riskLevel: string;
    dependencies: string[];
    platforms: { platformId: string; status: CompatStatus }[];
    compat: Record<string, CompatStatus>;
    sizeBytes: number;
    updatedAt: string;
  }[];
  relations: Relation[];
  conflicts: Conflict[];
}

const UNIVERSAL = { id: 'universal', name: 'Universal (Agent Skills)' };

export class SkillMap {
  private cache: { key: string; value: MapData } | null = null;

  constructor(private db: Db, private library: Library) {}

  private body(files: Map<string, Buffer>): string {
    const key = skillMdKey(files);
    return key ? parseSkillMd(files.get(key)!.toString('utf8')).body : '';
  }

  private adapterFor(platformId: string) {
    // Universal segue o padrão aberto Agent Skills, com a verificação mais estrita (a do Codex).
    const id = platformId === 'universal' ? 'codex' : platformId;
    const a = this.library.platforms.all().find((p) => p.id === id) ?? BUILTIN_ADAPTERS.find((p) => p.id === id);
    if (!a) throw new HttpError(400, `IA de destino desconhecida: ${platformId}`);
    return a;
  }

  platformName(platformId: string): string {
    if (platformId === 'universal') return UNIVERSAL.name;
    return this.adapterFor(platformId).name;
  }

  data(): MapData {
    const skills = this.library.list();
    const key = skills.map((s) => `${s.id}:${s.contentHash}:${s.updatedAt}`).join('|');
    if (this.cache?.key === key) return this.cache.value;
    const adapters = [...this.library.platforms.all().map((a) => a.id), 'universal'];
    const withFiles = skills.map((s) => ({ s, files: this.library.currentFiles(s) }));
    const { relations, conflicts } = computeRelations(
      withFiles.map(({ s, files }) => ({ id: s.id, name: s.name, slug: s.slug, description: s.description, body: this.body(files), tags: s.tags, category: s.category, subcategory: s.subcategory, dependencies: s.dependencies })),
    );
    const value: MapData = {
      skills: withFiles.map(({ s, files }) => ({
        id: s.id,
        name: s.name,
        slug: s.slug,
        summary: s.summary,
        description: s.description,
        category: s.category,
        subcategory: s.subcategory,
        tags: s.tags,
        classifiedBy: s.classifiedBy,
        riskLevel: s.riskLevel,
        dependencies: s.dependencies,
        platforms: s.platforms.map((p) => ({ platformId: p.platformId, status: p.status })),
        compat: Object.fromEntries(adapters.map((pid) => [pid, this.adapterFor(pid).check(files).status])),
        sizeBytes: s.files.reduce((a, f) => a + f.size, 0),
        updatedAt: s.updatedAt,
      })),
      relations,
      conflicts,
    };
    this.cache = { key, value };
    return value;
  }

  /** Monta as Skills do pacote para a IA escolhida: cópias adaptadas quando preciso, originais intactos. */
  private bundleSkills(ids: string[], platformId: string): BundleSkill[] {
    const adapter = this.adapterFor(platformId);
    return ids.map((id) => {
      const s = this.library.get(id);
      const files = this.library.currentFiles(s);
      const r = adapter.adapt(files, s.slug);
      return {
        id: s.id, name: s.name, slug: s.slug, description: s.description, summary: s.summary, category: s.category, subcategory: s.subcategory, tags: s.tags,
        author: s.author, license: s.license, version: s.version, repository: s.repository, sourceUrl: s.sourceUrl, dependencies: s.dependencies,
        riskLevel: s.riskLevel, risks: s.risks, compat: { status: r.status, issues: r.issues, changes: r.changes }, files: r.files ?? files, adapted: Boolean(r.files),
      };
    });
  }

  preview(ids: string[], platformId: string, format: BundleFormat, includeReferences: boolean) {
    const unique = [...new Set(ids)];
    const skills = this.bundleSkills(unique, platformId);
    const map = this.data();
    const conflicts = map.conflicts.filter((c) => c.skillIds.every((x) => unique.includes(x)));
    const recs = recommendForSelection(unique, map.relations).map((r) => ({ ...r, name: map.skills.find((s) => s.id === r.skillId)?.name ?? r.skillId }));
    const SCRIPT = /\.(sh|bash|zsh|ps1|psm1|bat|cmd|py|js|mjs|cjs|ts|rb|pl|php)$/i;
    return {
      platformId,
      platformName: this.platformName(platformId),
      categories: [...new Set(skills.map((s) => s.category ?? 'Sem categoria'))],
      skills: skills.map((s) => ({
        id: s.id,
        name: s.name,
        status: s.compat.status,
        issues: s.compat.issues,
        changes: s.compat.changes,
        adapted: s.adapted,
        license: s.license,
        riskLevel: s.riskLevel,
        externalFiles: [...s.files.keys()].filter((p) => SCRIPT.test(p)).length,
      })),
      dependencies: [...new Set(skills.flatMap((s) => s.dependencies))],
      conflicts: [
        ...conflicts.map((c) => c.reason),
        ...skills.filter((s) => s.compat.status === 'incompatible').map((s) => `${s.name} não é compatível com ${this.platformName(platformId)}: ${s.compat.issues.join('; ') || 'sem SKILL.md'}`),
        ...skills.filter((s) => !s.license).map((s) => `${s.name} não declara licença: confirme a permissão do autor antes de redistribuir`),
        ...skills.filter((s) => s.riskLevel === 'high').map((s) => `${s.name} tem trechos de risco alto sinalizados: revise antes de usar`),
      ],
      estimatedBytes: estimateBundleBytes(skills, format, includeReferences),
      recommendations: recs,
    };
  }

  export(input: { ids: string[]; platformId: string; format: BundleFormat; name: string; description: string; includeReferences: boolean }) {
    const ids = [...new Set(input.ids)];
    if (!ids.length) throw new HttpError(400, 'Selecione ao menos uma Skill');
    const skills = this.bundleSkills(ids, input.platformId);
    const map = this.data();
    const result = buildBundle(skills, {
      name: input.name,
      description: input.description,
      platformId: input.platformId,
      platformName: this.platformName(input.platformId),
      format: input.format,
      includeReferences: input.includeReferences,
      relations: map.relations.filter((r) => ids.includes(r.source) && ids.includes(r.target)),
      conflicts: map.conflicts,
      generatedAt: new Date().toISOString(),
    });
    this.library.log('export', `Pacote ${result.filename} gerado com ${ids.length} Skill(s)`);
    return result;
  }

  /* ------------------------------ Coleções ------------------------------ */

  private row(r: Record<string, unknown>): Collection {
    return {
      id: r.id as string,
      name: r.name as string,
      description: r.description as string,
      skillIds: j.parse<string[]>(r.skill_ids, []),
      platformId: r.platform_id as string,
      format: r.format as BundleFormat,
      includeReferences: Boolean(r.include_references),
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
    };
  }

  collections(): Collection[] {
    return (this.db.prepare('SELECT * FROM collections ORDER BY name COLLATE NOCASE').all() as Record<string, unknown>[]).map((r) => this.row(r));
  }

  getCollection(id: string): Collection {
    const r = this.db.prepare('SELECT * FROM collections WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!r) throw new HttpError(404, 'Coleção não encontrada');
    return this.row(r);
  }

  saveCollection(input: Omit<Collection, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Collection {
    const t = new Date().toISOString();
    const valid = input.skillIds.filter((id) => this.db.prepare('SELECT 1 FROM skills WHERE id = ?').get(id));
    const dup = this.db.prepare('SELECT id FROM collections WHERE name = ? AND id != ?').get(input.name, input.id ?? '');
    if (dup) throw new HttpError(409, 'Já existe uma coleção com esse nome');
    if (input.id) {
      this.getCollection(input.id);
      this.db
        .prepare('UPDATE collections SET name = ?, description = ?, skill_ids = ?, platform_id = ?, format = ?, include_references = ?, updated_at = ? WHERE id = ?')
        .run(input.name, input.description, j.str(valid), input.platformId, input.format, input.includeReferences ? 1 : 0, t, input.id);
      return this.getCollection(input.id);
    }
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO collections (id, name, description, skill_ids, platform_id, format, include_references, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.name, input.description, j.str(valid), input.platformId, input.format, input.includeReferences ? 1 : 0, t, t);
    this.library.log('collection', `Coleção ${input.name} criada (${valid.length} Skills)`);
    return this.getCollection(id);
  }

  duplicateCollection(id: string): Collection {
    const c = this.getCollection(id);
    let name = `${c.name} (cópia)`;
    for (let n = 2; this.db.prepare('SELECT 1 FROM collections WHERE name = ?').get(name); n++) name = `${c.name} (cópia ${n})`;
    return this.saveCollection({ ...c, id: undefined, name });
  }

  deleteCollection(id: string): void {
    const c = this.getCollection(id);
    this.db.prepare('DELETE FROM collections WHERE id = ?').run(id);
    this.library.log('collection', `Coleção ${c.name} excluída`);
  }
}
