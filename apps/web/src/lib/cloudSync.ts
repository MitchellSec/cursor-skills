import type { SupabaseClient } from '@supabase/supabase-js';
import { api, resolveMode } from './api';
import type { FileEntry, SkillPlatformLink, SkillVersion } from './types';

/*
 * Sincronização incremental entre o agente local e o Supabase.
 * Ordem: puxar (o que veio de outros computadores) e depois enviar (o que mudou aqui).
 * - Arquivos são blobs endereçados por hash: cada conteúdo sobe uma única vez (deduplicação).
 * - Versões são imutáveis; metadados seguem a edição mais recente (updated_at).
 * - Exclusões viram marcações (deleted_at) para chegar aos outros computadores.
 * O agente nunca recebe a sessão da nuvem: tudo passa por aqui, no navegador.
 */

const BUCKET = 'skill-blobs';
export const FREE_STORAGE_BYTES = 1024 * 1024 * 1024; // cota do plano gratuito do Supabase

interface LocalSkill {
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
  classifiedBy: string | null;
  riskLevel: string;
  contentHash: string;
  currentVersion: number;
  importedAt: string;
  updatedAt: string;
  versions: SkillVersion[];
  platforms: SkillPlatformLink[];
  installations: { id: string; platformId: string; scope: string; versionNo: number; installedAt: string }[];
}
interface LocalState {
  deviceId: string;
  skills: LocalSkill[];
  deletions: { skillId: string; at: string }[];
}

export interface SyncReport {
  pulled: { added: string[]; updated: string[]; removed: string[] };
  pushed: { skills: number; versions: number; files: number; bytes: number; deletions: number };
  conflicts: string[];
  usageBytes: number;
  at: string;
}

type Progress = (message: string) => void;

async function fetchAll<T>(sb: SupabaseClient, table: string, columns = '*', filter?: (q: ReturnType<SupabaseClient['from']>['select']) => unknown): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    let q = sb.from(table).select(columns).range(from, from + 999);
    if (filter) q = filter(q as never) as typeof q;
    const { data, error } = await q;
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function localBlob(hash: string): Promise<ArrayBuffer> {
  if ((await resolveMode()) === 'browser') {
    // Sem agente (celular, outro computador): os arquivos estão no IndexedDB deste navegador.
    const { localBlob: fromBrowser } = await import('./browser/sync');
    const b = await fromBrowser(hash);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  }
  const base = (import.meta.env.VITE_AGENT_URL as string | undefined)?.replace(/\/$/, '') ?? '';
  const token = localStorage.getItem('cursor-agent-token');
  const res = await fetch(`${base}/api/blobs/${hash}`, { credentials: 'same-origin', headers: base && token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error(`Arquivo local ${hash.slice(0, 8)} indisponível`);
  return res.arrayBuffer();
}

const manifestHashes = (v: { files: FileEntry[] }[], p: { adaptedManifest: FileEntry[] | null }[]) => [...v.flatMap((x) => x.files), ...p.flatMap((x) => x.adaptedManifest ?? [])];

export async function syncNow(sb: SupabaseClient, userId: string, progress: Progress = () => undefined): Promise<SyncReport> {
  const report: SyncReport = { pulled: { added: [], updated: [], removed: [] }, pushed: { skills: 0, versions: 0, files: 0, bytes: 0, deletions: 0 }, conflicts: [], usageBytes: 0, at: new Date().toISOString() };

  /* ------------------------------- Puxar ------------------------------- */
  progress('Lendo a biblioteca na nuvem…');
  type CloudSkillRow = Record<string, unknown> & { id: string; updated_at: string; deleted_at: string | null };
  const cloudSkills = await fetchAll<CloudSkillRow>(sb, 'skills');
  const cloudVersions = await fetchAll<{ skill_id: string; version_no: number; created_at: string; note: string; content_hash: string; manifest: FileEntry[] }>(sb, 'skill_versions');
  const cloudPlatforms = await fetchAll<{ skill_id: string; platform_id: string; status: string; adapted_manifest: FileEntry[] | null; changes: string[]; issues: string[]; saved_at: string }>(sb, 'skill_platforms');
  let local = await api.get<LocalState>('/sync/state');
  const localById = new Map(local.skills.map((s) => [s.id, s]));

  const incoming = cloudSkills
    .filter((c) => !c.deleted_at)
    .map((c) => {
      const versions = cloudVersions.filter((v) => v.skill_id === c.id).map((v) => ({ versionNo: v.version_no, createdAt: v.created_at, note: v.note, contentHash: v.content_hash, files: v.manifest }));
      const platforms = cloudPlatforms.filter((p) => p.skill_id === c.id).map((p) => ({ platformId: p.platform_id, status: p.status, adaptedManifest: p.adapted_manifest, changes: p.changes, issues: p.issues, savedAt: p.saved_at }));
      return {
        id: c.id, slug: c.slug, name: c.name, description: c.description, summary: c.summary, author: c.author, category: c.category, subcategory: c.subcategory,
        tags: c.tags, sourceType: c.source_type, sourceUrl: c.source_url, repository: c.repository, version: c.version, license: c.license, dependencies: c.dependencies,
        favorite: c.favorite, classifiedBy: c.classified_by, contentHash: c.content_hash, currentVersion: c.current_version, importedAt: c.imported_at, updatedAt: c.updated_at,
        versions, platforms,
      } as Record<string, unknown> & { id: string; name: string; updatedAt: string; versions: { contentHash: string; files: FileEntry[] }[]; platforms: { adaptedManifest: FileEntry[] | null; savedAt: string; platformId: string }[] };
    })
    .filter((c) => {
      if (!c.versions.length) return false;
      const l = localById.get(c.id);
      if (!l) return true;
      const known = new Set(l.versions.map((v) => v.contentHash));
      return c.updatedAt > l.updatedAt || c.versions.some((v) => !known.has(v.contentHash)) || c.platforms.some((p) => !l.platforms.find((x) => x.platformId === p.platformId && x.savedAt >= p.savedAt));
    });
  const cloudDeletions = cloudSkills.filter((c) => c.deleted_at && localById.has(c.id)).map((c) => ({ skillId: c.id, at: c.deleted_at! }));

  if (incoming.length || cloudDeletions.length) {
    const hashes = [...new Set(incoming.flatMap((c) => manifestHashes(c.versions, c.platforms).map((f) => f.hash)))];
    const { missing } = await api.post<{ missing: string[] }>('/sync/missing', { hashes });
    // Entrega em lotes para não montar requisições enormes.
    const batches: (typeof incoming)[] = [];
    let current: typeof incoming = [];
    let size = 0;
    for (const c of incoming) {
      const own = manifestHashes(c.versions, c.platforms).filter((f) => missing.includes(f.hash)).reduce((a, f) => a + f.size, 0);
      if (current.length && size + own > 25 * 1024 * 1024) {
        batches.push(current);
        current = [];
        size = 0;
      }
      current.push(c);
      size += own;
    }
    if (current.length) batches.push(current);
    const sent = new Set<string>();
    for (let i = 0; i < Math.max(batches.length, 1); i++) {
      const batch = batches[i] ?? [];
      const blobs: Record<string, string> = {};
      for (const f of batch.flatMap((c) => manifestHashes(c.versions, c.platforms))) {
        if (!missing.includes(f.hash) || sent.has(f.hash) || blobs[f.hash]) continue;
        progress(`Baixando arquivos (${Object.keys(blobs).length + sent.size + 1}/${missing.length})…`);
        const { data, error } = await sb.storage.from(BUCKET).download(`${userId}/${f.hash}`);
        if (error || !data) {
          report.conflicts.push(`Arquivo ${f.hash.slice(0, 8)} não encontrado na nuvem`);
          continue;
        }
        blobs[f.hash] = toBase64(await data.arrayBuffer());
      }
      Object.keys(blobs).forEach((h) => sent.add(h));
      progress('Atualizando a biblioteca local…');
      const r = await api.post<{ added: string[]; updated: string[]; removed: string[]; conflicts: string[] }>('/sync/merge', { skills: batch, deletions: i === 0 ? cloudDeletions : [], blobs });
      report.pulled.added.push(...r.added);
      report.pulled.updated.push(...r.updated);
      report.pulled.removed.push(...r.removed);
      report.conflicts.push(...r.conflicts);
    }
    local = await api.get<LocalState>('/sync/state');
  }

  /* ------------------------------- Enviar ------------------------------ */
  const cloudById = new Map(cloudSkills.map((c) => [c.id, c]));
  const cloudVersionKey = new Map(cloudVersions.map((v) => [`${v.skill_id}:${v.version_no}`, v.content_hash]));

  // Exclusões feitas aqui.
  for (const d of local.deletions) {
    const c = cloudById.get(d.skillId);
    if (c && !c.deleted_at && c.updated_at <= d.at) {
      const { error } = await sb.from('skills').update({ deleted_at: d.at, updated_at: d.at }).eq('id', d.skillId);
      if (error) report.conflicts.push(`Exclusão não enviada: ${error.message}`);
      else report.pushed.deletions++;
    }
  }

  // Arquivos que a nuvem ainda não tem.
  const cloudBlobs = new Set((await fetchAll<{ hash: string }>(sb, 'blobs', 'hash')).map((b) => b.hash));
  const needed = new Map<string, number>();
  for (const s of local.skills) for (const f of manifestHashes(s.versions, s.platforms)) needed.set(f.hash, f.size);
  const toUpload = [...needed.keys()].filter((h) => !cloudBlobs.has(h));
  let done = 0;
  for (const hash of toUpload) {
    progress(`Enviando arquivos (${++done}/${toUpload.length})…`);
    const data = await localBlob(hash);
    const { error } = await sb.storage.from(BUCKET).upload(`${userId}/${hash}`, new Blob([data]), { upsert: false, contentType: 'application/octet-stream' });
    if (error && !/exists|duplicate/i.test(error.message)) {
      report.conflicts.push(`Falha ao enviar arquivo ${hash.slice(0, 8)}: ${error.message}`);
      continue;
    }
    const { error: rowErr } = await sb.from('blobs').upsert({ hash, size: data.byteLength }, { onConflict: 'user_id,hash', ignoreDuplicates: true });
    if (rowErr) report.conflicts.push(`Arquivo ${hash.slice(0, 8)}: ${rowErr.message}`);
    report.pushed.files++;
    report.pushed.bytes += data.byteLength;
  }

  // Skills, versões e associações.
  for (const s of local.skills) {
    const c = cloudById.get(s.id);
    const meta = {
      id: s.id, slug: s.slug, name: s.name, description: s.description, summary: s.summary, author: s.author, category: s.category, subcategory: s.subcategory, tags: s.tags,
      source_type: s.sourceType, source_url: s.sourceUrl, repository: s.repository, version: s.version, license: s.license, dependencies: s.dependencies, favorite: s.favorite,
      classified_by: s.classifiedBy, risk_level: s.riskLevel, content_hash: s.contentHash, current_version: s.currentVersion, imported_at: s.importedAt, updated_at: s.updatedAt, deleted_at: null,
    };
    if (!c || c.deleted_at || s.updatedAt > c.updated_at) {
      progress(`Enviando ${s.name}…`);
      const { error } = await sb.from('skills').upsert(meta, { onConflict: 'id' });
      if (error) {
        report.conflicts.push(`${s.name}: ${/skills_user_id_slug/.test(error.message) ? 'outra Skill na nuvem já usa este nome' : error.message}`);
        continue;
      }
      report.pushed.skills++;
    }
    const newVersions = s.versions.filter((v) => !cloudVersionKey.has(`${s.id}:${v.versionNo}`));
    if (newVersions.length) {
      const { error } = await sb.from('skill_versions').insert(newVersions.map((v) => ({ skill_id: s.id, version_no: v.versionNo, created_at: v.createdAt, note: v.note, content_hash: v.contentHash, manifest: v.files, device_id: local.deviceId })));
      if (error) report.conflicts.push(`${s.name} (versões): ${error.message}`);
      else report.pushed.versions += newVersions.length;
    }
    const plats = s.platforms.filter((p) => {
      const cp = cloudPlatforms.find((x) => x.skill_id === s.id && x.platform_id === p.platformId);
      return !cp || p.savedAt > cp.saved_at;
    });
    if (plats.length) {
      const { error } = await sb.from('skill_platforms').upsert(plats.map((p) => ({ skill_id: s.id, platform_id: p.platformId, status: p.status, adapted_manifest: p.adaptedManifest, changes: p.changes, issues: p.issues, saved_at: p.savedAt })), { onConflict: 'skill_id,platform_id' });
      if (error) report.conflicts.push(`${s.name} (IAs): ${error.message}`);
    }
  }

  // Instalações deste computador (para mostrar em outros onde cada Skill já está).
  await sb.from('installations').delete().eq('device_id', local.deviceId);
  const inst = local.skills.flatMap((s) => s.installations.map((i) => ({ id: i.id, skill_id: s.id, platform_id: i.platformId, device_id: local.deviceId, scope: i.scope, version_no: i.versionNo, installed_at: i.installedAt })));
  if (inst.length) {
    const { error } = await sb.from('installations').insert(inst.filter((i) => cloudById.has(i.skill_id) || local.skills.some((s) => s.id === i.skill_id)));
    if (error) report.conflicts.push(`Instalações: ${error.message}`);
  }

  // Uso da cota.
  const { data: usage } = await sb.from('storage_usage').select('bytes').maybeSingle();
  report.usageBytes = Number((usage as { bytes?: number } | null)?.bytes ?? 0);
  localStorage.setItem('cursor-last-sync', JSON.stringify({ at: report.at, usageBytes: report.usageBytes }));
  return report;
}

export function lastSync(): { at: string; usageBytes: number } | null {
  try {
    return JSON.parse(localStorage.getItem('cursor-last-sync') ?? 'null') as { at: string; usageBytes: number } | null;
  } catch {
    return null;
  }
}

let inFlight: Promise<SyncReport> | null = null;
/** Uma sincronização por vez: chamadas simultâneas (automática e botão) recebem o mesmo resultado. */
export function runSync(sb: SupabaseClient, userId: string, progress?: Progress): Promise<SyncReport> {
  inFlight ??= syncNow(sb, userId, progress).finally(() => {
    inFlight = null;
  });
  return inFlight;
}
