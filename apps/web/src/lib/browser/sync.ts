import type { FileEntry, SkillPlatformLink, SkillVersion } from '@cursor/shared';
import { blobs, kv } from './store';
import { scanRisks, sha256 } from './engine';

/*
 * Sincronização no modo navegador (celular, outro computador sem o agente).
 * Mesmo contrato das rotas /sync do agente: a interface lê o estado daqui, conversa com o
 * Supabase usando a sessão do usuário e devolve o que veio da nuvem para ser gravado no IndexedDB.
 * Versões nunca são sobrescritas; metadados seguem a edição mais recente.
 */

/** Forma mínima do registro guardado pelo backend do navegador. */
export interface SyncStored {
  id: string;
  slug: string;
  name: string;
  description: string;
  summary: string | null;
  author: string | null;
  category: string | null;
  subcategory: string | null;
  tags: string[];
  sourceType: string;
  sourceUrl: string | null;
  repository: string | null;
  version: string | null;
  license: string | null;
  dependencies: string[];
  favorite: boolean;
  classifiedBy: 'ai' | 'rules' | 'user' | null;
  riskLevel: string;
  risks: unknown[];
  contentHash: string;
  currentVersion: number;
  importedAt: string;
  updatedAt: string;
  versions: SkillVersion[];
  platforms: SkillPlatformLink[];
  analyzedHash: string | null;
}
export interface SyncLibrary {
  skills: Record<string, SyncStored>;
  deletions: string[];
  /** Quando cada exclusão aconteceu (para chegar aos outros dispositivos). */
  deletedAt?: Record<string, string>;
}

interface CloudSkill extends Omit<SyncStored, 'riskLevel' | 'risks' | 'analyzedHash'> {
  riskLevel?: string;
}
interface MergeRequest {
  skills: CloudSkill[];
  deletions: { skillId: string; at: string }[];
  blobs: Record<string, string>;
}

const HASH = /^[a-f0-9]{64}$/;

export async function deviceId(): Promise<string> {
  let id = await kv.get<string>('device-id');
  if (!id) {
    id = crypto.randomUUID();
    await kv.set('device-id', id);
  }
  return id;
}

export async function syncState(l: SyncLibrary) {
  return {
    deviceId: await deviceId(),
    skills: Object.values(l.skills).map(({ analyzedHash: _a, risks: _r, ...s }) => ({ ...s, installations: [] })),
    deletions: Object.entries(l.deletedAt ?? {}).map(([skillId, at]) => ({ skillId, at })),
  };
}

export async function syncMissing(hashes: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const h of new Set(hashes)) if (HASH.test(h) && !(await blobs.has(h))) out.push(h);
  return out;
}

export async function localBlob(hash: string): Promise<Uint8Array> {
  const b = HASH.test(hash) ? await blobs.get(hash) : undefined;
  if (!b) throw new Error(`Arquivo local ${hash.slice(0, 8)} indisponível`);
  return b;
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function filesOf(manifest: FileEntry[]): Promise<Map<string, Uint8Array>> {
  const m = new Map<string, Uint8Array>();
  for (const f of manifest) {
    const b = await blobs.get(f.hash);
    if (b) m.set(f.path, b);
  }
  return m;
}

function uniqueSlug(l: SyncLibrary, slug: string, id: string): string {
  let candidate = slug;
  for (let n = 2; Object.values(l.skills).some((s) => s.slug === candidate && s.id !== id); n++) candidate = `${slug}-${n}`;
  return candidate;
}

export async function syncMerge(l: SyncLibrary, input: MergeRequest) {
  const report = { added: [] as string[], updated: [] as string[], removed: [] as string[], conflicts: [] as string[] };

  // 1) Arquivos: só entram se o conteúdo bater com o hash.
  for (const [hash, b64] of Object.entries(input.blobs ?? {})) {
    const buf = fromBase64(b64);
    if ((await sha256(buf)) !== hash) throw new Error(`Arquivo corrompido na sincronização (${hash.slice(0, 8)})`);
    await blobs.put(hash, buf);
  }

  for (const cs of input.skills ?? []) {
    const needed = [...cs.versions.flatMap((v) => v.files), ...cs.platforms.flatMap((p) => p.adaptedManifest ?? [])].map((f) => f.hash);
    const lacking = (await syncMissing(needed)).length;
    if (lacking) {
      report.conflicts.push(`${cs.name}: ${lacking} arquivo(s) não chegaram; tente sincronizar de novo`);
      continue;
    }
    const deletedAt = l.deletedAt?.[cs.id];
    if (deletedAt && deletedAt >= cs.updatedAt) continue; // excluída aqui depois da última edição na nuvem

    const local = l.skills[cs.id];
    const cur = cs.versions.find((v) => v.versionNo === cs.currentVersion) ?? cs.versions.at(-1)!;
    if (!local) {
      const risk = scanRisks(await filesOf(cur.files));
      l.skills[cs.id] = {
        ...cs,
        slug: uniqueSlug(l, cs.slug, cs.id),
        riskLevel: risk.level,
        risks: risk.findings,
        contentHash: cur.contentHash,
        currentVersion: cur.versionNo,
        analyzedHash: cs.classifiedBy ? cur.contentHash : null,
        versions: [...cs.versions].sort((a, b) => a.versionNo - b.versionNo),
        platforms: [...cs.platforms],
      };
      if (deletedAt) {
        delete l.deletedAt![cs.id];
        l.deletions = l.deletions.filter((d) => d !== cs.id);
      }
      report.added.push(cs.name);
      continue;
    }

    let changed = false;
    const byHash = new Map(local.versions.map((v) => [v.contentHash, v.versionNo]));
    const cloudToLocal = new Map<number, number>();
    let maxNo = Math.max(0, ...local.versions.map((v) => v.versionNo));
    for (const v of [...cs.versions].sort((a, b) => a.versionNo - b.versionNo)) {
      const known = byHash.get(v.contentHash);
      if (known) {
        cloudToLocal.set(v.versionNo, known);
        continue;
      }
      // Mesma numeração com conteúdo diferente (edições paralelas): a versão de fora ganha número novo.
      const taken = local.versions.some((lv) => lv.versionNo === v.versionNo);
      const no = taken ? ++maxNo : v.versionNo;
      maxNo = Math.max(maxNo, no);
      local.versions.push({ ...v, versionNo: no, note: taken ? `${v.note} (outro dispositivo)`.slice(0, 200) : v.note });
      byHash.set(v.contentHash, no);
      cloudToLocal.set(v.versionNo, no);
      changed = true;
    }
    local.versions.sort((a, b) => a.versionNo - b.versionNo);
    if (cs.updatedAt > local.updatedAt) {
      const no = cloudToLocal.get(cs.currentVersion) ?? local.currentVersion;
      const v = local.versions.find((x) => x.versionNo === no) ?? local.versions.at(-1)!;
      const risk = scanRisks(await filesOf(v.files));
      Object.assign(local, {
        name: cs.name, description: cs.description, summary: cs.summary, author: cs.author, category: cs.category, subcategory: cs.subcategory, tags: cs.tags,
        version: cs.version, license: cs.license, dependencies: cs.dependencies, favorite: cs.favorite, classifiedBy: cs.classifiedBy,
        currentVersion: v.versionNo, contentHash: v.contentHash, riskLevel: risk.level, risks: risk.findings, updatedAt: cs.updatedAt,
        analyzedHash: cs.classifiedBy ? v.contentHash : local.analyzedHash,
      });
      changed = true;
    }
    for (const p of cs.platforms) {
      const i = local.platforms.findIndex((x) => x.platformId === p.platformId);
      if (i >= 0 && local.platforms[i]!.savedAt >= p.savedAt) continue;
      if (i >= 0) local.platforms[i] = p;
      else local.platforms.push(p);
      changed = true;
    }
    if (changed) report.updated.push(cs.name);
  }

  // 2) Exclusões feitas em outros dispositivos.
  for (const d of input.deletions ?? []) {
    const s = l.skills[d.skillId];
    if (!s || s.updatedAt > d.at) continue;
    delete l.skills[d.skillId];
    report.removed.push(s.name);
  }
  return report;
}
