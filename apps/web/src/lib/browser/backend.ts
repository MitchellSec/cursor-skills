import { zipSync } from 'fflate';
import { mergeSkillCopies, slugify, type ActivityEntry, type AiJob, type AutopilotStatus, type Classification, type FileEntry, type Skill, type SkillPlatformLink, type SkillVersion, type SourceType } from '@cursor/shared';
import { computeRelations, recommendForSelection } from '@cursor/ai-engine/relations';
import { buildBundle, estimateBundleBytes, type BundleFormat, type BundleSkill } from '@cursor/skill-engine/bundle';
import { findDuplicates, recommendForTask, type SimilarityDoc } from '@cursor/ai-engine/similarity';
import { parseSkillMd, serializeSkillMd } from '@cursor/skill-engine/frontmatter';
import { blobs, kv, persistStorage } from './store';
import { syncMerge, syncMissing, syncState, type SyncLibrary } from './sync';
import {
  adapt,
  analyze,
  bytes,
  checkCompat,
  contentHashOf,
  downloadGitHub,
  EngineError,
  extractZip,
  findSkillRoots,
  manifestOf,
  normalizeRelPath,
  PLATFORMS,
  scanRisks,
  skillMdKey,
  subtree,
  text,
  type Analysis,
  type Files,
} from './engine';

/*
 * Backend do modo navegador: implementa as rotas da API do agente sobre o IndexedDB,
 * para que a mesma interface funcione sem o agente. O que exige o computador (instalar nas IAs,
 * ler pastas, projetos) responde com uma explicação para conectar o agente, que é opcional.
 */

const NEEDS_AGENT = 'Esta ação usa o computador (pastas das IAs e projetos) e exige o agente local, que é opcional. Veja Configurações › Agente local.';

interface Stored extends Omit<Skill, 'files' | 'installations'> {
  versions: SkillVersion[];
  analyzedHash: string | null;
}
interface Library {
  skills: Record<string, Stored>;
  deletions: string[];
  /** Quando cada exclusão aconteceu, para a sincronização levar aos outros dispositivos. */
  deletedAt?: Record<string, string>;
}
interface HistoryRow {
  id: number;
  skillId: string;
  skillName: string;
  at: string;
  engine: 'ai' | 'rules';
  model: string | null;
  result: Classification;
  applied: boolean;
}

export class BackendError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> = {}) {
    super(message);
  }
}

const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();

/* ------------------------------- Persistência ------------------------------ */

let cache: Library | null = null;
async function lib(): Promise<Library> {
  cache ??= (await kv.get<Library>('library')) ?? { skills: {}, deletions: [] };
  return cache;
}
async function save(): Promise<void> {
  if (cache) await kv.set('library', cache);
}
async function log(kind: string, message: string, skillId: string | null = null): Promise<void> {
  const list = (await kv.get<ActivityEntry[]>('activity')) ?? [];
  list.unshift({ id: (list[0]?.id ?? 0) + 1, at: now(), kind, message, skillId });
  await kv.set('activity', list.slice(0, 300));
}

async function putFiles(files: Files): Promise<FileEntry[]> {
  const manifest = await manifestOf(files);
  for (const f of manifest) if (!(await blobs.has(f.hash))) await blobs.put(f.hash, files.get(f.path)!);
  return manifest;
}
async function loadFiles(manifest: FileEntry[]): Promise<Files> {
  const out: Files = new Map();
  for (const f of manifest) {
    const b = await blobs.get(f.hash);
    if (!b) throw new BackendError(500, `Arquivo ausente no armazenamento: ${f.path}`);
    out.set(f.path, b);
  }
  return out;
}

function current(s: Stored): SkillVersion {
  return s.versions.find((v) => v.versionNo === s.currentVersion) ?? s.versions[0]!;
}
function view(s: Stored): Skill {
  const { versions: _v, analyzedHash: _a, ...rest } = s;
  return { ...rest, files: current(s).files, installations: [] };
}
async function getStored(id: string): Promise<Stored> {
  const s = (await lib()).skills[id];
  if (!s) throw new BackendError(404, 'Skill não encontrada');
  return s;
}

/* ------------------------------- Importação ------------------------------- */

interface Candidate {
  root: string;
  files: Files;
  analysis: Analysis;
  variants?: string[];
}
interface Staging {
  sourceType: SourceType;
  sourceUrl: string | null;
  repository: string | null;
  candidates: Candidate[];
}
const staging = new Map<string, Staging>();

/** Skills da origem, com as cópias da mesma Skill (uma pasta por IA) juntas em uma só. */
function splitCandidates(files: Files, fallbackName: string): Candidate[] {
  const raw = findSkillRoots(files).map((root) => {
    const f = subtree(files, root);
    const analysis = analyze(f, root ? (root.split('/').pop() ?? fallbackName) : fallbackName);
    return { root, files: f, analysis, name: analysis.name };
  });
  return mergeSkillCopies(raw).map(({ root, files: f, analysis, variants }) => ({ root, files: f, analysis, variants }));
}

async function stage(files: Files, sourceType: SourceType, sourceUrl: string | null, repository: string | null, fallbackName: string) {
  const candidates = splitCandidates(files, fallbackName);
  if (!candidates.length) throw new BackendError(422, 'Nenhum arquivo SKILL.md foi encontrado nesta origem');
  const id = uuid();
  staging.set(id, { sourceType, sourceUrl, repository, candidates });
  const l = await lib();
  return {
    stagingId: id,
    sourceType,
    sourceUrl,
    candidates: await Promise.all(
      candidates.map(async (c) => {
        const manifest = await manifestOf(c.files);
        const hash = await contentHashOf(manifest);
        const risk = scanRisks(c.files);
        const slug = slugify(c.analysis.name) || 'skill';
        const same = Object.values(l.skills).find((s) => s.versions.some((v) => v.contentHash === hash));
        const sameName = same ? undefined : Object.values(l.skills).find((s) => s.slug === slug);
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
          duplicateOf: same ? { id: same.id, name: same.name, kind: 'identical' } : sameName ? { id: sameName.id, name: sameName.name, kind: 'same-name' } : null,
          compat: Object.fromEntries(PLATFORMS.map((p) => [p.id, checkCompat(c.files, p.id)])),
          variants: c.variants ?? [],
        };
      }),
    ),
  };
}

async function saveToPlatforms(s: Stored, ids: string[]): Promise<void> {
  const files = await loadFiles(current(s).files);
  const links: SkillPlatformLink[] = s.platforms.filter((p) => !ids.includes(p.platformId));
  for (const pid of ids) {
    if (!PLATFORMS.some((p) => p.id === pid)) continue;
    const c = checkCompat(files, pid);
    const adapted = adapt(files, s.slug, c);
    let manifest = adapted ? await putFiles(adapted) : null;
    if (manifest && (await contentHashOf(manifest)) === s.contentHash) manifest = null;
    links.push({ platformId: pid, status: c.status, adaptedManifest: c.status === 'incompatible' ? null : manifest, changes: c.changes, issues: c.issues, savedAt: now() });
  }
  s.platforms = links.sort((a, b) => a.platformId.localeCompare(b.platformId));
}

async function commit(stagingId: string, roots: string[], platformIds: string[]): Promise<Skill[]> {
  const st = staging.get(stagingId);
  if (!st) throw new BackendError(410, 'A pré-visualização expirou. Importe novamente.');
  const l = await lib();
  const out: Skill[] = [];
  for (const c of st.candidates.filter((x) => roots.includes(x.root))) {
    const manifest = await putFiles(c.files);
    const hash = await contentHashOf(manifest);
    const existing = Object.values(l.skills).find((s) => s.contentHash === hash);
    if (existing) {
      if (platformIds.length) await saveToPlatforms(existing, [...new Set([...existing.platforms.map((p) => p.platformId), ...platformIds])]);
      out.push(view(existing));
      continue;
    }
    let slug = slugify(c.analysis.name) || 'skill';
    for (let n = 2; Object.values(l.skills).some((s) => s.slug === slug); n++) slug = `${slugify(c.analysis.name) || 'skill'}-${n}`;
    const risk = scanRisks(c.files);
    const t = now();
    const s: Stored = {
      id: uuid(), slug, name: c.analysis.name, description: c.analysis.description, summary: null, author: c.analysis.author, category: null, subcategory: null,
      tags: c.analysis.tags, sourceType: st.sourceType, repository: st.repository, version: c.analysis.version, license: c.analysis.license, dependencies: c.analysis.dependencies,
      sourceUrl: st.sourceType === 'github' && c.root && st.repository ? `${st.repository}/tree/HEAD/${c.root}` : st.sourceUrl,
      favorite: false, classifiedBy: null, riskLevel: risk.level, risks: risk.findings, contentHash: hash, currentVersion: 1, platforms: [], importedAt: t, updatedAt: t,
      versions: [{ versionNo: 1, createdAt: t, note: 'Importação original', contentHash: hash, files: manifest }], analyzedHash: null,
    };
    if (platformIds.length) await saveToPlatforms(s, platformIds);
    l.skills[s.id] = s;
    await log('import', `${s.name} importada (${st.sourceType})`, s.id);
    out.push(view(s));
  }
  staging.delete(stagingId);
  await save();
  void persistStorage();
  return out;
}

async function newVersion(s: Stored, files: Files, note: string): Promise<void> {
  const manifest = await putFiles(files);
  const hash = await contentHashOf(manifest);
  if (hash === s.contentHash) return;
  const no = Math.max(...s.versions.map((v) => v.versionNo)) + 1;
  const a = analyze(files, s.slug);
  const risk = scanRisks(files);
  s.versions.push({ versionNo: no, createdAt: now(), note: note.slice(0, 200), contentHash: hash, files: manifest });
  Object.assign(s, { currentVersion: no, contentHash: hash, description: a.description || s.description, dependencies: a.dependencies, riskLevel: risk.level, risks: risk.findings, updatedAt: now() });
  if (s.platforms.length) await saveToPlatforms(s, s.platforms.map((p) => p.platformId));
}

/* ------------------------ Regras locais (sem IA) ------------------------ */

async function bodyOf(s: Stored): Promise<string> {
  const files = await loadFiles(current(s).files);
  const key = skillMdKey(files);
  return key ? parseSkillMd(text(files.get(key)!)).body : '';
}

function docs(l: Library, bodies: Map<string, string>): SimilarityDoc[] {
  return Object.values(l.skills).map((s) => ({ id: s.id, name: s.name, description: s.description, body: bodies.get(s.id) ?? '', tags: s.tags, category: s.category, subcategory: s.subcategory, contentHash: s.contentHash, installedOn: [] }));
}

/* --------------------------------- Rotas --------------------------------- */

function zipDownload(name: string, entries: Record<string, Uint8Array>): { blob: Blob; filename: string } {
  return { blob: new Blob([zipSync(entries, { level: 6 }) as BlobPart], { type: 'application/zip' }), filename: name };
}

export async function handle(method: string, rawPath: string, body?: unknown): Promise<unknown> {
  try {
    return await route(method, rawPath, body);
  } catch (err) {
    if (err instanceof BackendError) throw err;
    if (err instanceof EngineError) throw new BackendError(err.status, err.message);
    throw new BackendError(500, (err as Error).message || 'Falha na operação');
  }
}

async function route(method: string, rawPath: string, body?: unknown): Promise<unknown> {
  const url = new URL(rawPath, 'http://local');
  const path = url.pathname;
  const q = url.searchParams;
  const b = (body ?? {}) as Record<string, unknown>;
  const m = (re: RegExp) => re.exec(path);
  const l = await lib();
  let r: RegExpExecArray | null;

  if (method === 'GET' && path === '/health') return { ok: true, app: 'cursor-browser' };
  if (method === 'GET' && path === '/status') {
    return { version: 'navegador', deviceId: 'browser', dataDir: 'Este navegador (IndexedDB)', platform: 'browser', uptimeSeconds: 0, ai: { enabled: false, reachable: false, model: '', modelInstalled: false, loaded: false }, cloud: { configured: false } };
  }
  if (method === 'GET' && path === '/dashboard') {
    const skills = Object.values(l.skills);
    return {
      totalSkills: skills.length,
      installedSkills: 0,
      configuredPlatforms: new Set(skills.flatMap((s) => s.platforms.map((p) => p.platformId))).size,
      detectedPlatforms: 0,
      pendingAnalysis: skills.filter((s) => s.analyzedHash !== s.contentHash).length,
      favorites: skills.filter((s) => s.favorite).length,
      riskySkills: skills.filter((s) => s.riskLevel === 'high' || s.riskLevel === 'medium').length,
      recent: [...skills].sort((a, x) => x.importedAt.localeCompare(a.importedAt)).slice(0, 5).map((s) => ({ id: s.id, name: s.name, category: s.category, importedAt: s.importedAt, sourceType: s.sourceType })),
      activity: ((await kv.get<ActivityEntry[]>('activity')) ?? []).slice(0, 12),
    };
  }
  if (method === 'GET' && path === '/activity') return ((await kv.get<ActivityEntry[]>('activity')) ?? []).slice(0, 100);

  /* Skills */
  if (method === 'GET' && path === '/skills') return Object.values(l.skills).map(view).sort((a, x) => a.name.localeCompare(x.name));
  if ((r = m(/^\/skills\/([\w-]+)$/))) {
    const s = await getStored(r[1]!);
    if (method === 'GET') return view(s);
    if (method === 'PATCH') {
      for (const k of ['name', 'description', 'author', 'category', 'subcategory', 'favorite', 'license', 'version'] as const) if (k in b) (s as unknown as Record<string, unknown>)[k] = b[k] === '' ? null : b[k];
      if (Array.isArray(b.tags)) s.tags = [...new Set((b.tags as string[]).map((t) => t.toLowerCase()))];
      if ('category' in b || 'subcategory' in b || 'tags' in b) s.classifiedBy = 'user';
      s.updatedAt = now();
      await save();
      return view(s);
    }
    if (method === 'DELETE') {
      delete l.skills[s.id];
      l.deletions.push(s.id);
      (l.deletedAt ??= {})[s.id] = now();
      await save();
      await log('delete', `${s.name} excluída da biblioteca`);
      return undefined;
    }
  }
  if ((r = m(/^\/skills\/([\w-]+)\/file$/))) {
    const s = await getStored(r[1]!);
    if (method === 'GET') {
      const v = q.get('version') ? s.versions.find((x) => x.versionNo === Number(q.get('version'))) : current(s);
      const entry = v?.files.find((f) => f.path === normalizeRelPath(q.get('path') ?? ''));
      if (!entry) throw new BackendError(404, 'Arquivo não encontrado');
      return text((await blobs.get(entry.hash)) ?? new Uint8Array());
    }
    if (method === 'PUT') {
      const p = normalizeRelPath(String(b.path ?? ''));
      const files = await loadFiles(current(s).files);
      files.set(p, bytes(String(b.content ?? '')));
      await newVersion(s, files, String(b.note ?? '') || `Edição de ${p}`);
      await save();
      return view(s);
    }
    if (method === 'DELETE') {
      const p = normalizeRelPath(q.get('path') ?? '');
      const files = await loadFiles(current(s).files);
      if (p === skillMdKey(files)) throw new BackendError(400, 'O SKILL.md não pode ser removido');
      files.delete(p);
      await newVersion(s, files, `Remoção de ${p}`);
      await save();
      return view(s);
    }
  }
  if (method === 'GET' && (r = m(/^\/skills\/([\w-]+)\/versions$/))) return [...(await getStored(r[1]!)).versions].reverse();
  if (method === 'POST' && (r = m(/^\/skills\/([\w-]+)\/restore$/))) {
    const s = await getStored(r[1]!);
    const v = s.versions.find((x) => x.versionNo === Number(b.versionNo));
    if (!v) throw new BackendError(404, 'Versão não encontrada');
    await newVersion(s, await loadFiles(v.files), `Restaurada a partir da v${v.versionNo}`);
    await save();
    return view(s);
  }
  if (method === 'POST' && (r = m(/^\/skills\/([\w-]+)\/duplicate$/))) {
    const s = await getStored(r[1]!);
    let slug = `${s.slug}-copia`;
    for (let n = 2; Object.values(l.skills).some((x) => x.slug === slug); n++) slug = `${s.slug}-copia-${n}`;
    const files = await loadFiles(current(s).files);
    const key = skillMdKey(files);
    if (key) {
      const parsed = parseSkillMd(text(files.get(key)!));
      if (parsed.hasFrontmatter && !parsed.error) files.set(key, bytes(serializeSkillMd({ ...parsed.frontmatter, name: slug }, parsed.body)));
    }
    const manifest = await putFiles(files);
    const hash = await contentHashOf(manifest);
    const t = now();
    const copy: Stored = { ...structuredClone(s), id: uuid(), slug, name: `${s.name} (cópia)`, sourceType: 'manual', contentHash: hash, currentVersion: 1, importedAt: t, updatedAt: t, favorite: false, versions: [{ versionNo: 1, createdAt: t, note: `Duplicada de ${s.name}`, contentHash: hash, files: manifest }] };
    l.skills[copy.id] = copy;
    await save();
    return view(copy);
  }
  if (method === 'GET' && (r = m(/^\/skills\/([\w-]+)\/compat$/))) {
    const s = await getStored(r[1]!);
    const files = await loadFiles(current(s).files);
    return Object.fromEntries(
      PLATFORMS.map((p) => {
        const c = checkCompat(files, p.id);
        const ad = adapt(files, s.slug, c);
        return [p.id, { ...c, adaptedPreview: ad ? text(ad.get('SKILL.md')!).slice(0, 4000) : null }];
      }),
    );
  }
  if (method === 'POST' && (r = m(/^\/skills\/([\w-]+)\/platforms$/))) {
    const s = await getStored(r[1]!);
    await saveToPlatforms(s, [...new Set([...s.platforms.map((p) => p.platformId), ...((b.platformIds as string[]) ?? [])])]);
    await save();
    await log('save', `${s.name} salva para ${(b.platformIds as string[]).length} plataforma(s)`, s.id);
    return view(s);
  }
  if (method === 'DELETE' && (r = m(/^\/skills\/([\w-]+)\/platforms\/([\w-]+)$/))) {
    const s = await getStored(r[1]!);
    s.platforms = s.platforms.filter((p) => p.platformId !== r![2]);
    await save();
    return view(s);
  }
  if (m(/^\/skills\/[\w-]+\/(install|installations\/[\w-]+)$/)) throw new BackendError(409, NEEDS_AGENT);
  if (method === 'POST' && (r = m(/^\/skills\/([\w-]+)\/check-update$/))) {
    const s = await getStored(r[1]!);
    if (s.sourceType !== 'github' || !s.sourceUrl) return { available: false, reason: 'Só Skills do GitHub verificam atualização no modo navegador' };
    const dl = await downloadGitHub(s.sourceUrl);
    const cands = splitCandidates(dl.files, s.slug);
    const match = cands.find((c) => slugify(c.analysis.name) === s.slug) ?? (cands.length === 1 ? cands[0] : undefined);
    if (!match) return { available: false, reason: 'A Skill não foi encontrada na origem' };
    const files = match.files;
    const hash = await contentHashOf(await manifestOf(files));
    if (s.versions.some((v) => v.contentHash === hash)) return { available: false, reason: 'Sem alterações na origem' };
    staging.set(`update:${s.id}`, { sourceType: 'github', sourceUrl: s.sourceUrl, repository: s.repository, candidates: [{ root: '', files, analysis: analyze(files, s.slug) }] });
    return { available: true, reason: 'A origem tem conteúdo novo' };
  }
  if (method === 'POST' && (r = m(/^\/skills\/([\w-]+)\/update$/))) {
    const s = await getStored(r[1]!);
    const st = staging.get(`update:${s.id}`);
    if (!st) throw new BackendError(410, 'Verifique a atualização novamente');
    await newVersion(s, st.candidates[0]!.files, 'Atualização da origem');
    staging.delete(`update:${s.id}`);
    await save();
    return view(s);
  }
  if (method === 'POST' && path === '/skills/export') {
    const entries: Record<string, Uint8Array> = {};
    for (const id of (b.ids as string[]) ?? []) {
      const s = await getStored(id);
      for (const [p, data] of await loadFiles(current(s).files)) entries[`${s.slug}/${p}`] = data;
    }
    const ids = (b.ids as string[]) ?? [];
    return zipDownload(ids.length === 1 ? `${(await getStored(ids[0]!)).slug}.zip` : `cursor-skills-${ids.length}.zip`, entries);
  }
  if (method === 'GET' && path === '/export/all') {
    const entries: Record<string, Uint8Array> = { 'library.json': bytes(JSON.stringify({ format: 'cursor-library', version: 1, exportedAt: now(), skills: Object.values(l.skills) }, null, 2)) };
    for (const s of Object.values(l.skills)) for (const v of s.versions) for (const f of v.files) entries[`blobs/${f.hash}`] ??= (await blobs.get(f.hash)) ?? new Uint8Array();
    return zipDownload(`cursor-biblioteca-${now().slice(0, 10)}.zip`, entries);
  }
  if (method === 'POST' && path === '/backup') throw new BackendError(409, 'No modo navegador, use "Baixar exportação completa" para guardar um backup.');

  /* Importação */
  if (method === 'POST' && path === '/import/preview') {
    if (b.type === 'github') {
      const dl = await downloadGitHub(String(b.url));
      return stage(dl.files, 'github', String(b.url), dl.repository, dl.fallbackName);
    }
    if (b.type === 'manual') {
      const slug = slugify(String(b.name)) || 'nova-skill';
      const md = serializeSkillMd({ name: slug, description: String(b.description) }, String(b.body || `# ${b.name}\n`));
      return stage(new Map([['SKILL.md', bytes(md)]]), 'manual', null, null, slug);
    }
    throw new BackendError(409, NEEDS_AGENT);
  }
  if (method === 'POST' && path === '/import/upload') {
    const file = body as File;
    const data = new Uint8Array(await file.arrayBuffer());
    const name = (q.get('filename') ?? 'skill').replace(/\.(zip|md)$/i, '');
    if (q.get('kind') === 'zip') return stage(extractZip(data), 'zip', q.get('filename'), null, name);
    const parsed = parseSkillMd(text(data));
    return stage(new Map([['SKILL.md', data]]), 'skill-md', q.get('filename'), null, typeof parsed.frontmatter.name === 'string' ? parsed.frontmatter.name : name);
  }
  if (method === 'POST' && path === '/import/commit') return commit(String(b.stagingId), (b.roots as string[]) ?? [], (b.platformIds as string[]) ?? []);
  if (method === 'GET' && (r = m(/^\/import\/staging\/([\w-]+)\/file$/))) {
    const st = staging.get(r[1]!);
    const c = st?.candidates.find((x) => x.root === (q.get('root') ?? ''));
    const f = c?.files.get(normalizeRelPath(q.get('path') ?? ''));
    if (!f) throw new BackendError(404, 'Arquivo não encontrado');
    return text(f);
  }

  /* Plataformas */
  if (method === 'GET' && (path === '/platforms' || path === '/platforms/refresh') || (method === 'POST' && path === '/platforms/refresh')) {
    return PLATFORMS.map((p) => ({ id: p.id, name: p.name, builtin: true, userSkillsDir: p.user, projectSkillsDir: p.project, configDir: null, detected: false, version: null, docsUrl: p.docs, formatFamily: 'agent-skills' }));
  }
  if (method === 'GET' && m(/^\/platforms\/[\w-]+\/installed$/)) return [];
  if (path.startsWith('/platforms')) throw new BackendError(409, NEEDS_AGENT);

  /* Cursor Intelligence */
  if (method === 'GET' && path === '/ai/duplicates') {
    const bodies = new Map<string, string>();
    for (const s of Object.values(l.skills)) bodies.set(s.id, await bodyOf(s));
    return findDuplicates(docs(l, bodies));
  }
  if (method === 'POST' && path === '/ai/recommend') {
    const bodies = new Map<string, string>();
    for (const s of Object.values(l.skills)) bodies.set(s.id, await bodyOf(s));
    let d = docs(l, bodies);
    if (b.platformId) d = d.filter((x) => l.skills[x.id]!.platforms.some((p) => p.platformId === b.platformId));
    return recommendForTask(String(b.task ?? ''), d);
  }

  /* Skill Map */
  if (method === 'GET' && path === '/map') return mapData(l);
  if (method === 'POST' && path === '/map/preview') return mapPreview(l, (b.ids as string[]) ?? [], String(b.platformId), (b.format as BundleFormat) ?? 'zip', b.includeReferences !== false);
  if (method === 'POST' && path === '/map/export') {
    const ids = [...new Set((b.ids as string[]) ?? [])];
    if (!ids.length) throw new BackendError(400, 'Selecione ao menos uma Skill');
    const map = await mapData(l);
    const pid = String(b.platformId);
    const r = buildBundle(await bundleSkills(l, ids, pid), {
      name: String(b.name ?? ''),
      description: String(b.description ?? ''),
      platformId: pid,
      platformName: platformName(pid),
      format: (b.format as BundleFormat) ?? 'zip',
      includeReferences: b.includeReferences !== false,
      relations: map.relations.filter((x) => ids.includes(x.source) && ids.includes(x.target)),
      conflicts: map.conflicts,
      generatedAt: now(),
    });
    await log('export', `Pacote ${r.filename} gerado com ${ids.length} Skill(s)`);
    return { blob: new Blob([r.data as BlobPart], { type: r.mime }), filename: r.filename };
  }
  if (path === '/collections' || path.startsWith('/collections/')) return collectionsRoute(method, path, b, l);

  /* Explorar */
  if (method === 'GET' && path === '/explore/references') return EXPLORE_REFERENCES;
  if (method === 'GET' && path === '/explore/search') {
    const term = q.get('q') ?? '';
    const res = await fetch(`https://api.github.com/search/repositories?q=${encodeURIComponent(`${term} SKILL.md in:readme,description,name`)}&sort=stars&per_page=20`, { headers: { Accept: 'application/vnd.github+json' } });
    if (res.status === 403 || res.status === 429) throw new BackendError(429, 'Limite de buscas do GitHub atingido. Aguarde um minuto.');
    if (!res.ok) throw new BackendError(502, `GitHub respondeu HTTP ${res.status}`);
    const data = (await res.json()) as { items?: { full_name: string; html_url: string; description: string | null; stargazers_count: number; license: { spdx_id: string } | null; pushed_at: string; owner: { login: string } }[] };
    return (data.items ?? []).map((x) => ({ fullName: x.full_name, url: x.html_url, description: x.description, stars: x.stargazers_count, license: x.license?.spdx_id ?? null, pushedAt: x.pushed_at, owner: x.owner.login }));
  }

  /* Projetos e roteador exigem o agente */
  if (method === 'GET' && (path === '/projects' || path === '/profiles' || path === '/router/events')) return [];
  /* Sincronização com a nuvem (mesmo contrato do agente) */
  if (method === 'GET' && path === '/sync/state') return syncState(l as unknown as SyncLibrary);
  if (method === 'POST' && path === '/sync/missing') return { missing: await syncMissing(Array.isArray(b.hashes) ? (b.hashes as string[]) : []) };
  if (method === 'POST' && path === '/sync/merge') {
    const report = await syncMerge(l as unknown as SyncLibrary, b as never);
    await save();
    if (report.added.length || report.updated.length || report.removed.length) {
      await log('sync', `Sincronização: ${report.added.length} nova(s), ${report.updated.length} atualizada(s), ${report.removed.length} removida(s)`);
    }
    return report;
  }

  if (path.startsWith('/projects') || path.startsWith('/profiles') || path.startsWith('/router') || path.startsWith('/sync') || path.startsWith('/blobs')) throw new BackendError(409, NEEDS_AGENT);

  /* Configurações */
  if (method === 'GET' && path === '/settings') {
    const est = await navigator.storage?.estimate?.().catch(() => undefined);
    return { dataDir: 'Este navegador (IndexedDB)', homeDir: '', authorizedDirs: [], storage: { blobs: await blobs.count(), bytes: est?.usage ?? 0, backups: 0, backupBytes: 0 }, allowedOrigins: [], deviceId: 'browser' };
  }
  if (path === '/settings') throw new BackendError(409, NEEDS_AGENT);

  throw new BackendError(404, 'Não encontrado');
}

const EXPLORE_REFERENCES = [
  { name: 'Impeccable', description: 'Design, crítica, auditoria e refinamento de interfaces frontend.', author: 'Paul Bakaus', repository: 'https://github.com/pbakaus/impeccable', importUrl: 'https://github.com/pbakaus/impeccable/tree/HEAD/.claude/skills/impeccable', license: 'Apache-2.0' },
  { name: 'Frontend Design', description: 'Direção visual intencional para interfaces, evitando padrões genéricos.', author: 'Anthropic', repository: 'https://github.com/anthropics/skills', importUrl: 'https://github.com/anthropics/skills/tree/main/skills/frontend-design', license: 'Ver LICENSE.txt na pasta da Skill' },
];

/* -------------------------------- Skill Map -------------------------------- */

const platformName = (pid: string) => (pid === 'universal' ? 'Universal (Agent Skills)' : (PLATFORMS.find((p) => p.id === pid)?.name ?? pid));
// Universal segue o padrão aberto, com a verificação mais estrita (a mesma do Codex).
const checkFor = (pid: string) => (pid === 'universal' ? 'codex' : pid);
const SCRIPT_RE = /\.(sh|bash|zsh|ps1|psm1|bat|cmd|py|js|mjs|cjs|ts|rb|pl|php)$/i;

type MapData = Awaited<ReturnType<typeof buildMap>>;
let mapCache: { key: string; value: MapData } | null = null;

async function mapData(l: Library): Promise<MapData> {
  const skills = Object.values(l.skills);
  const key = skills.map((s) => `${s.id}:${s.contentHash}:${s.updatedAt}`).join('|');
  if (mapCache?.key === key) return mapCache.value;
  const value = await buildMap(skills);
  mapCache = { key, value };
  return value;
}

function bodyOfFiles(files: Files): string {
  const k = skillMdKey(files);
  return k ? parseSkillMd(text(files.get(k)!)).body : '';
}

async function buildMap(skills: Stored[]) {
  const rows: { s: Stored; files: Files }[] = [];
  for (const s of skills) rows.push({ s, files: await loadFiles(current(s).files) });
  const { relations, conflicts } = computeRelations(
    rows.map(({ s, files }) => ({ id: s.id, name: s.name, slug: s.slug, description: s.description, body: bodyOfFiles(files), tags: s.tags, category: s.category, subcategory: s.subcategory, dependencies: s.dependencies })),
  );
  return {
    skills: rows.map(({ s, files }) => ({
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
      compat: Object.fromEntries([...PLATFORMS.map((p) => p.id), 'universal'].map((pid) => [pid, checkCompat(files, checkFor(pid)).status])),
      sizeBytes: current(s).files.reduce((a, f) => a + f.size, 0),
      updatedAt: s.updatedAt,
    })),
    relations,
    conflicts,
  };
}

async function bundleSkills(l: Library, ids: string[], pid: string): Promise<BundleSkill[]> {
  if (pid !== 'universal' && !PLATFORMS.some((p) => p.id === pid)) throw new BackendError(400, `IA de destino desconhecida: ${pid}`);
  const out: BundleSkill[] = [];
  for (const id of ids) {
    const s = l.skills[id];
    if (!s) throw new BackendError(404, 'Skill não encontrada');
    const files = await loadFiles(current(s).files);
    const c = checkCompat(files, checkFor(pid));
    const ad = adapt(files, s.slug, c);
    out.push({
      id: s.id, name: s.name, slug: s.slug, description: s.description, summary: s.summary, category: s.category, subcategory: s.subcategory, tags: s.tags,
      author: s.author, license: s.license, version: s.version, repository: s.repository, sourceUrl: s.sourceUrl, dependencies: s.dependencies,
      riskLevel: s.riskLevel, risks: s.risks, compat: c, files: ad ?? files, adapted: Boolean(ad),
    });
  }
  return out;
}

async function mapPreview(l: Library, rawIds: string[], pid: string, format: BundleFormat, includeReferences: boolean) {
  const ids = [...new Set(rawIds)].filter((id) => l.skills[id]);
  const skills = await bundleSkills(l, ids, pid);
  const map = await mapData(l);
  return {
    platformId: pid,
    platformName: platformName(pid),
    categories: [...new Set(skills.map((s) => s.category ?? 'Sem categoria'))],
    skills: skills.map((s) => ({ id: s.id, name: s.name, status: s.compat.status, issues: s.compat.issues, changes: s.compat.changes, adapted: s.adapted, license: s.license, riskLevel: s.riskLevel, externalFiles: [...s.files.keys()].filter((p) => SCRIPT_RE.test(p)).length })),
    dependencies: [...new Set(skills.flatMap((s) => s.dependencies))],
    conflicts: [
      ...map.conflicts.filter((c) => c.skillIds.every((x) => ids.includes(x))).map((c) => c.reason),
      ...skills.filter((s) => s.compat.status === 'incompatible').map((s) => `${s.name} não é compatível com ${platformName(pid)}: ${s.compat.issues.join('; ') || 'sem SKILL.md'}`),
      ...skills.filter((s) => !s.license).map((s) => `${s.name} não declara licença: confirme a permissão do autor antes de redistribuir`),
      ...skills.filter((s) => s.riskLevel === 'high').map((s) => `${s.name} tem trechos de risco alto sinalizados: revise antes de usar`),
    ],
    estimatedBytes: estimateBundleBytes(skills, format, includeReferences),
    recommendations: recommendForSelection(ids, map.relations).map((r) => ({ ...r, name: l.skills[r.skillId]?.name ?? r.skillId })),
  };
}

interface Coll {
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

async function collectionsRoute(method: string, path: string, b: Record<string, unknown>, l: Library): Promise<unknown> {
  const list = (await kv.get<Coll[]>('collections')) ?? [];
  const persist = (next: Coll[]) => kv.set('collections', next.sort((a, x) => a.name.localeCompare(x.name)));
  const clean = (id?: string): Omit<Coll, 'id' | 'createdAt' | 'updatedAt'> => {
    const name = String(b.name ?? '').trim().slice(0, 60);
    if (!name) throw new BackendError(400, 'Dê um nome à coleção');
    if (list.some((c) => c.name === name && c.id !== id)) throw new BackendError(409, 'Já existe uma coleção com esse nome');
    return {
      name,
      description: String(b.description ?? '').trim().slice(0, 300),
      skillIds: ((b.skillIds as string[]) ?? []).filter((x) => l.skills[x]),
      platformId: String(b.platformId ?? 'claude-code'),
      format: b.format === 'md' ? 'md' : 'zip',
      includeReferences: b.includeReferences !== false,
    };
  };
  if (method === 'GET' && path === '/collections') return list;
  if (method === 'POST' && path === '/collections') {
    const c: Coll = { ...clean(), id: uuid(), createdAt: now(), updatedAt: now() };
    await persist([...list, c]);
    return c;
  }
  const m = /^\/collections\/([\w-]+)(\/duplicate)?$/.exec(path);
  const found = m ? list.find((c) => c.id === m[1]) : undefined;
  if (!found) throw new BackendError(404, 'Coleção não encontrada');
  if (method === 'PUT') {
    const c: Coll = { ...found, ...clean(found.id), updatedAt: now() };
    await persist(list.map((x) => (x.id === c.id ? c : x)));
    return c;
  }
  if (method === 'POST' && m?.[2]) {
    let name = `${found.name} (cópia)`;
    for (let n = 2; list.some((c) => c.name === name); n++) name = `${found.name} (cópia ${n})`;
    const c: Coll = { ...found, id: uuid(), name, createdAt: now(), updatedAt: now() };
    await persist([...list, c]);
    return c;
  }
  if (method === 'DELETE') {
    await persist(list.filter((x) => x.id !== found.id));
    return undefined;
  }
  throw new BackendError(404, 'Não encontrado');
}
