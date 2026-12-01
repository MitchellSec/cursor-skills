import { z } from 'zod';
import type { FileEntry, SkillVersion } from '@cursor/shared';
import { scanRisks, sha256 } from '@cursor/skill-engine';
import { j, tx, type Db } from './db.ts';
import { HttpError } from './errors.ts';
import type { Library } from './library.ts';

/*
 * Sincronização com a nuvem.
 * As credenciais do Supabase ficam apenas no navegador: a interface lê o estado local por aqui,
 * envia para a nuvem com a sessão do usuário e devolve ao agente o que veio de outros computadores.
 * O agente nunca recebe tokens da nuvem.
 */

const Hash = z.string().regex(/^[a-f0-9]{64}$/);
const Entry = z.object({ path: z.string().min(1).max(400), hash: Hash, size: z.number().int().min(0).max(10 * 1024 * 1024) });
const Iso = z.string().datetime({ offset: true });

const CloudVersion = z.object({ versionNo: z.number().int().positive(), createdAt: Iso, note: z.string().max(200), contentHash: Hash, files: z.array(Entry).max(2000) });
const CloudPlatform = z.object({
  platformId: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/),
  status: z.enum(['compatible', 'needs-adaptation', 'partial', 'incompatible', 'unverified']),
  adaptedManifest: z.array(Entry).max(2000).nullable(),
  changes: z.array(z.string().max(300)).max(50),
  issues: z.array(z.string().max(300)).max(50),
  savedAt: Iso,
});
const CloudSkill = z.object({
  id: z.string().uuid(),
  slug: z.string().min(1).max(64),
  name: z.string().min(1).max(64),
  description: z.string().max(1024),
  summary: z.string().max(400).nullable(),
  author: z.string().max(200).nullable(),
  category: z.string().max(60).nullable(),
  subcategory: z.string().max(60).nullable(),
  tags: z.array(z.string().max(40)).max(30),
  sourceType: z.enum(['github', 'git', 'zip', 'folder', 'skill-md', 'detected', 'manual']),
  sourceUrl: z.string().max(1000).nullable(),
  repository: z.string().max(1000).nullable(),
  version: z.string().max(40).nullable(),
  license: z.string().max(100).nullable(),
  dependencies: z.array(z.string().max(200)).max(100),
  favorite: z.boolean(),
  classifiedBy: z.enum(['ai', 'rules', 'user']).nullable(),
  contentHash: Hash,
  currentVersion: z.number().int().positive(),
  importedAt: Iso,
  updatedAt: Iso,
  versions: z.array(CloudVersion).min(1).max(500),
  platforms: z.array(CloudPlatform).max(20),
});
export const MergeRequest = z.object({
  skills: z.array(CloudSkill).max(1000),
  deletions: z.array(z.object({ skillId: z.string().uuid(), at: Iso })).max(5000),
  /** Conteúdo (base64) dos blobs que o agente ainda não tem. */
  blobs: z.record(Hash, z.string()).default({}),
});
export type MergeRequest = z.infer<typeof MergeRequest>;

export interface MergeReport {
  added: string[];
  updated: string[];
  removed: string[];
  conflicts: string[];
}

export class Sync {
  constructor(private db: Db, private library: Library) {}

  /** Estado local completo (metadados, versões, associações e exclusões) para enviar à nuvem. */
  state(): { deviceId: string; skills: unknown[]; deletions: { skillId: string; at: string }[] } {
    const skills = this.library.list().map((s) => ({
      id: s.id,
      slug: s.slug,
      name: s.name,
      description: s.description,
      summary: s.summary,
      author: s.author,
      category: s.category,
      subcategory: s.subcategory,
      tags: s.tags,
      sourceType: s.sourceType,
      sourceUrl: s.sourceUrl,
      repository: s.repository,
      version: s.version,
      license: s.license,
      dependencies: s.dependencies,
      favorite: s.favorite,
      classifiedBy: s.classifiedBy,
      riskLevel: s.riskLevel,
      contentHash: s.contentHash,
      currentVersion: s.currentVersion,
      importedAt: s.importedAt,
      updatedAt: s.updatedAt,
      versions: this.library.versions(s.id),
      platforms: s.platforms,
      installations: s.installations.map((i) => ({ id: i.id, platformId: i.platformId, scope: i.scope, versionNo: i.versionNo, installedAt: i.installedAt })),
    }));
    const deletions = (this.db.prepare('SELECT skill_id, at FROM deletions').all() as { skill_id: string; at: string }[]).map((d) => ({ skillId: d.skill_id, at: d.at }));
    return { deviceId: this.library.config.deviceId, skills, deletions };
  }

  missing(hashes: string[]): string[] {
    return [...new Set(hashes)].filter((h) => !this.library.blobs.has(h));
  }

  blob(hash: string): Buffer {
    if (!/^[a-f0-9]{64}$/.test(hash) || !this.library.blobs.has(hash)) throw new HttpError(404, 'Arquivo não encontrado');
    return this.library.blobs.get(hash);
  }

  /** Incorpora o que veio da nuvem. Versões nunca são sobrescritas; metadados seguem a edição mais recente. */
  async merge(input: MergeRequest): Promise<MergeReport> {
    const report: MergeReport = { added: [], updated: [], removed: [], conflicts: [] };

    // 1) Blobs recebidos: só são aceitos se o conteúdo bater com o hash.
    for (const [hash, b64] of Object.entries(input.blobs)) {
      const buf = Buffer.from(b64, 'base64');
      if (sha256(buf) !== hash) throw new HttpError(400, `Arquivo corrompido na sincronização (${hash.slice(0, 8)})`);
      this.library.blobs.put(buf);
    }

    const localDeletions = new Map((this.db.prepare('SELECT skill_id, at FROM deletions').all() as { skill_id: string; at: string }[]).map((d) => [d.skill_id, d.at]));

    for (const cs of input.skills) {
      const needed = [...cs.versions.flatMap((v) => v.files), ...cs.platforms.flatMap((p) => p.adaptedManifest ?? [])].map((f) => f.hash);
      const lacking = needed.filter((h) => !this.library.blobs.has(h));
      if (lacking.length) {
        report.conflicts.push(`${cs.name}: ${lacking.length} arquivo(s) não chegaram; tente sincronizar de novo`);
        continue;
      }
      const deletedAt = localDeletions.get(cs.id);
      if (deletedAt && deletedAt >= cs.updatedAt) continue; // excluída aqui depois da última edição na nuvem

      const local = this.db.prepare('SELECT id, updated_at, current_version FROM skills WHERE id = ?').get(cs.id) as { id: string; updated_at: string; current_version: number } | undefined;
      if (!local) {
        this.insertSkill(cs);
        if (deletedAt) this.db.prepare('DELETE FROM deletions WHERE skill_id = ?').run(cs.id);
        report.added.push(cs.name);
      } else if (this.mergeExisting(cs, local)) {
        report.updated.push(cs.name);
      }
    }

    // 2) Exclusões feitas em outros computadores.
    for (const d of input.deletions) {
      const local = this.db.prepare('SELECT name, updated_at FROM skills WHERE id = ?').get(d.skillId) as { name: string; updated_at: string } | undefined;
      if (!local || local.updated_at > d.at) continue;
      const installed = (this.db.prepare('SELECT COUNT(*) AS n FROM installations WHERE skill_id = ?').get(d.skillId) as { n: number }).n;
      if (installed) {
        report.conflicts.push(`${local.name} foi excluída em outro computador, mas está instalada aqui; desinstale para concluir`);
        continue;
      }
      await this.library.remove(d.skillId);
      report.removed.push(local.name);
    }

    if (report.added.length || report.updated.length || report.removed.length) {
      this.library.log('sync', `Sincronização: ${report.added.length} nova(s), ${report.updated.length} atualizada(s), ${report.removed.length} removida(s)`);
    }
    return report;
  }

  private uniqueSlug(slug: string, id: string): string {
    let candidate = slug;
    for (let n = 2; ; n++) {
      const row = this.db.prepare('SELECT id FROM skills WHERE slug = ?').get(candidate) as { id: string } | undefined;
      if (!row || row.id === id) return candidate;
      candidate = `${slug}-${n}`;
    }
  }

  private insertSkill(cs: z.infer<typeof CloudSkill>): void {
    const current = cs.versions.find((v) => v.versionNo === cs.currentVersion) ?? cs.versions.at(-1)!;
    const risk = scanRisks(this.library.blobs.load(current.files));
    tx(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO skills (id, slug, name, description, summary, author, category, subcategory, tags, source_type, source_url, repository, version, license, dependencies, favorite, classified_by, analyzed_hash, risk_level, risks, content_hash, current_version, imported_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          cs.id, this.uniqueSlug(cs.slug, cs.id), cs.name, cs.description, cs.summary, cs.author, cs.category, cs.subcategory, j.str(cs.tags), cs.sourceType, cs.sourceUrl, cs.repository, cs.version, cs.license,
          j.str(cs.dependencies), cs.favorite ? 1 : 0, cs.classifiedBy, cs.classifiedBy ? current.contentHash : null, risk.level, j.str(risk.findings), current.contentHash, current.versionNo, cs.importedAt, cs.updatedAt,
        );
      const ins = this.db.prepare('INSERT INTO skill_versions (skill_id, version_no, created_at, note, content_hash, manifest) VALUES (?, ?, ?, ?, ?, ?)');
      for (const v of cs.versions) ins.run(cs.id, v.versionNo, v.createdAt, v.note, v.contentHash, j.str(v.files));
      this.upsertPlatforms(cs, true);
    });
  }

  private mergeExisting(cs: z.infer<typeof CloudSkill>, local: { id: string; updated_at: string; current_version: number }): boolean {
    let changed = false;
    const localVersions: SkillVersion[] = this.library.versions(cs.id);
    const byHash = new Map(localVersions.map((v) => [v.contentHash, v.versionNo]));
    const cloudToLocal = new Map<number, number>();
    tx(this.db, () => {
      let maxNo = Math.max(0, ...localVersions.map((v) => v.versionNo));
      for (const v of [...cs.versions].sort((a, b) => a.versionNo - b.versionNo)) {
        const known = byHash.get(v.contentHash);
        if (known) {
          cloudToLocal.set(v.versionNo, known);
          continue;
        }
        // Mesma numeração com conteúdo diferente (edições paralelas): a versão de fora ganha um número novo.
        const taken = localVersions.some((lv) => lv.versionNo === v.versionNo);
        const no = taken ? ++maxNo : v.versionNo;
        maxNo = Math.max(maxNo, no);
        this.db.prepare('INSERT INTO skill_versions (skill_id, version_no, created_at, note, content_hash, manifest) VALUES (?, ?, ?, ?, ?, ?)').run(cs.id, no, v.createdAt, taken ? `${v.note} (outro computador)`.slice(0, 200) : v.note, v.contentHash, j.str(v.files));
        byHash.set(v.contentHash, no);
        cloudToLocal.set(v.versionNo, no);
        changed = true;
      }
      if (cs.updatedAt > local.updated_at) {
        const currentNo = cloudToLocal.get(cs.currentVersion) ?? local.current_version;
        const cur = this.library.version(cs.id, currentNo);
        const risk = scanRisks(this.library.blobs.load(cur.files));
        this.db
          .prepare(
            `UPDATE skills SET name = ?, description = ?, summary = ?, author = ?, category = ?, subcategory = ?, tags = ?, version = ?, license = ?, dependencies = ?, favorite = ?, classified_by = ?,
             current_version = ?, content_hash = ?, risk_level = ?, risks = ?, analyzed_hash = CASE WHEN ? IS NULL THEN analyzed_hash ELSE ? END, updated_at = ? WHERE id = ?`,
          )
          .run(cs.name, cs.description, cs.summary, cs.author, cs.category, cs.subcategory, j.str(cs.tags), cs.version, cs.license, j.str(cs.dependencies), cs.favorite ? 1 : 0, cs.classifiedBy, currentNo, cur.contentHash, risk.level, j.str(risk.findings), cs.classifiedBy, cur.contentHash, cs.updatedAt, cs.id);
        changed = true;
      }
      if (this.upsertPlatforms(cs, false)) changed = true;
    });
    return changed;
  }

  private upsertPlatforms(cs: z.infer<typeof CloudSkill>, fresh: boolean): boolean {
    let changed = false;
    for (const p of cs.platforms) {
      const row = fresh ? undefined : (this.db.prepare('SELECT saved_at FROM skill_platforms WHERE skill_id = ? AND platform_id = ?').get(cs.id, p.platformId) as { saved_at: string } | undefined);
      if (row && row.saved_at >= p.savedAt) continue;
      this.db
        .prepare('INSERT OR REPLACE INTO skill_platforms (skill_id, platform_id, status, adapted_manifest, changes, issues, saved_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(cs.id, p.platformId, p.status, p.adaptedManifest ? j.str(p.adaptedManifest as FileEntry[]) : null, j.str(p.changes), j.str(p.issues), p.savedAt);
      changed = true;
    }
    return changed;
  }
}
