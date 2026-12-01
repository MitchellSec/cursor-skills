import { unzipSync } from 'fflate';
import { slugify, type CompatStatus, type FileEntry, type RiskFinding, type RiskLevel } from '@cursor/shared';
import { fmString, fmStringList, parseSkillMd, serializeSkillMd } from '@cursor/skill-engine/frontmatter';
import { scanRisks as scanRisksNode } from '@cursor/skill-engine/risk';

/*
 * Motor de Skills para o modo navegador: mesmas regras do agente (limites, caminhos seguros,
 * riscos, compatibilidade), sem acesso a disco e sem executar nada.
 */

export type Files = Map<string, Uint8Array>;
export const LIMITS = { maxFiles: 2000, maxFileBytes: 10 * 1024 * 1024, maxTotalBytes: 50 * 1024 * 1024 };

const enc = new TextEncoder();
const dec = new TextDecoder();
export const text = (b: Uint8Array) => dec.decode(b);
export const bytes = (s: string) => enc.encode(s);

export class EngineError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function sha256(data: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function manifestOf(files: Files): Promise<FileEntry[]> {
  const out: FileEntry[] = [];
  for (const [path, b] of files) out.push({ path, hash: await sha256(b), size: b.byteLength });
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export async function contentHashOf(manifest: FileEntry[]): Promise<string> {
  return sha256(bytes(manifest.map((f) => `${f.path}\0${f.hash}`).join('\n')));
}

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
const IGNORED = /(^|\/)(\.git|node_modules|__MACOSX|\.DS_Store|Thumbs\.db)(\/|$)/;

/** Mesma proteção do agente contra Path Traversal / Zip Slip. */
export function normalizeRelPath(input: string): string {
  if (!input || input.length > 400 || input.includes('\0')) throw new EngineError(400, 'Caminho inválido');
  const unified = input.replace(/\\/g, '/');
  if (unified.startsWith('/') || /^[a-zA-Z]:/.test(unified)) throw new EngineError(400, `Caminho absoluto não permitido: ${input}`);
  const parts: string[] = [];
  for (const raw of unified.split('/')) {
    if (raw === '' || raw === '.') continue;
    if (raw === '..') throw new EngineError(400, `Travessia de diretório não permitida: ${input}`);
    if (RESERVED.test(raw) || /[<>:"|?*\x00-\x1f]/.test(raw)) throw new EngineError(400, `Nome inválido: ${raw}`);
    parts.push(raw);
  }
  if (!parts.length) throw new EngineError(400, 'Caminho vazio');
  return parts.join('/');
}

export function extractZip(data: Uint8Array): Files {
  if (data.byteLength > LIMITS.maxTotalBytes) throw new EngineError(413, 'Arquivo ZIP excede 50 MB');
  let count = 0;
  let total = 0;
  const raw = unzipSync(data, {
    filter(f) {
      if (f.name.endsWith('/')) return false;
      if (++count > LIMITS.maxFiles) throw new EngineError(413, `O ZIP contém mais de ${LIMITS.maxFiles} arquivos`);
      if (f.originalSize > LIMITS.maxFileBytes) throw new EngineError(413, `Arquivo grande demais no ZIP: ${f.name}`);
      total += f.originalSize;
      if (total > LIMITS.maxTotalBytes) throw new EngineError(413, 'Conteúdo descompactado excede o limite');
      return true;
    },
  });
  const files: Files = new Map();
  for (const [name, content] of Object.entries(raw)) {
    if (IGNORED.test(name)) continue;
    let rel: string;
    try {
      rel = normalizeRelPath(name);
    } catch (e) {
      throw new EngineError(400, `ZIP rejeitado (Zip Slip): ${(e as Error).message}`);
    }
    files.set(rel, content);
  }
  return stripSingleRoot(files);
}

export function subtree(files: Files, prefix: string): Files {
  if (!prefix) return new Map(files);
  const p = prefix.endsWith('/') ? prefix : `${prefix}/`;
  const out: Files = new Map();
  for (const [k, v] of files) if (k.startsWith(p)) out.set(k.slice(p.length), v);
  return out;
}

export function stripSingleRoot(files: Files): Files {
  const tops = new Set([...files.keys()].map((k) => (k.includes('/') ? k.split('/')[0] : '')));
  if (tops.size === 1) {
    const [top] = [...tops];
    if (top) return subtree(files, top);
  }
  return files;
}

export function findSkillRoots(files: Files): string[] {
  const roots = [...files.keys()]
    .filter((p) => (p.split('/').pop() ?? '').toLowerCase() === 'skill.md')
    .map((p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''))
    .sort((a, b) => a.length - b.length);
  const out: string[] = [];
  for (const r of roots) if (!out.some((o) => o === '' || r.startsWith(`${o}/`))) out.push(r);
  return out;
}

export const skillMdKey = (files: Files) => [...files.keys()].find((p) => !p.includes('/') && p.toLowerCase() === 'skill.md') ?? null;

const SCRIPT = /\.(sh|bash|zsh|ps1|psm1|bat|cmd|py|js|mjs|cjs|ts|rb|pl|php)$/i;
const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export interface Analysis {
  name: string;
  description: string;
  author: string | null;
  version: string | null;
  license: string | null;
  tags: string[];
  dependencies: string[];
  frontmatter: Record<string, unknown>;
  body: string;
  structure: { scripts: string[]; references: string[]; assets: string[]; templates: string[]; other: string[] };
  validation: { errors: string[]; warnings: string[] };
}

export function analyze(files: Files, fallbackName: string): Analysis {
  const key = skillMdKey(files);
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!key) errors.push('Arquivo SKILL.md não encontrado na raiz da Skill');
  const parsed = parseSkillMd(key ? text(files.get(key)!) : '');
  if (parsed.error) errors.push(parsed.error);
  if (key && !parsed.hasFrontmatter) errors.push('SKILL.md sem frontmatter YAML (campos name e description)');
  const fm = parsed.frontmatter;
  const meta = (fm.metadata && typeof fm.metadata === 'object' && !Array.isArray(fm.metadata) ? fm.metadata : {}) as Record<string, unknown>;
  let name = fmString(fm, 'name') ?? '';
  if (!name) {
    errors.push('Campo obrigatório "name" ausente');
    name = fallbackName;
  } else if (!NAME_RE.test(name)) warnings.push('"name" fora do padrão Agent Skills (minúsculas, números e hífens)');
  const description = fmString(fm, 'description') ?? '';
  if (!description) errors.push('Campo obrigatório "description" ausente');
  const structure = { scripts: [] as string[], references: [] as string[], assets: [] as string[], templates: [] as string[], other: [] as string[] };
  for (const p of files.keys()) {
    if (p === key) continue;
    const top = p.split('/')[0]?.toLowerCase();
    if (top === 'scripts' || (SCRIPT.test(p) && !p.includes('/'))) structure.scripts.push(p);
    else if (top === 'references' || top === 'reference' || top === 'docs') structure.references.push(p);
    else if (top === 'assets') structure.assets.push(p);
    else if (top === 'templates') structure.templates.push(p);
    else structure.other.push(p);
  }
  const deps = new Set(fmStringList(fm, 'dependencies'));
  const pkg = files.get('package.json');
  if (pkg) {
    try {
      Object.keys((JSON.parse(text(pkg)) as { dependencies?: Record<string, string> }).dependencies ?? {}).forEach((d) => deps.add(`npm:${d}`));
    } catch {
      warnings.push('package.json inválido');
    }
  }
  return {
    name,
    description,
    author: fmString(fm, 'author') ?? fmString(meta, 'author'),
    version: fmString(fm, 'version') ?? fmString(meta, 'version'),
    license: fmString(fm, 'license'),
    tags: [...new Set([...fmStringList(fm, 'tags'), ...fmStringList(meta, 'tags')])].slice(0, 20),
    dependencies: [...deps].slice(0, 100),
    frontmatter: fm,
    body: parsed.body,
    structure,
    validation: { errors, warnings },
  };
}

/** Adapta o analisador de riscos do agente (espera Buffer) para Uint8Array. */
class TextBytes extends Uint8Array {
  override toString(): string {
    return dec.decode(this);
  }
}
export function scanRisks(files: Files): { level: RiskLevel; findings: RiskFinding[] } {
  const wrapped = new Map([...files].map(([k, v]) => [k, new TextBytes(v)]));
  return scanRisksNode(wrapped as unknown as Parameters<typeof scanRisksNode>[0]);
}

/* ------------------------------ Plataformas ------------------------------ */

export const PLATFORMS = [
  { id: 'claude-code', name: 'Claude Code', user: '~/.claude/skills', project: '.claude/skills', docs: 'https://code.claude.com/docs/en/skills', claudeFields: false },
  { id: 'codex', name: 'OpenAI Codex', user: '~/.agents/skills', project: '.agents/skills', docs: 'https://developers.openai.com/codex/skills', claudeFields: true },
  { id: 'gemini-cli', name: 'Gemini CLI', user: '~/.gemini/skills', project: '.gemini/skills', docs: 'https://geminicli.com/docs/cli/skills/', claudeFields: true },
  { id: 'copilot', name: 'GitHub Copilot', user: '~/.copilot/skills', project: '.github/skills', docs: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills', claudeFields: true },
];
const CLAUDE_ONLY = ['allowed-tools', 'model', 'disable-model-invocation', 'user-invocable', 'argument-hint', 'context', 'agent', 'hooks'];

export interface Compat {
  status: CompatStatus;
  issues: string[];
  changes: string[];
}

export function checkCompat(files: Files, platformId: string): Compat {
  const p = PLATFORMS.find((x) => x.id === platformId)!;
  const key = skillMdKey(files);
  if (!key) return { status: 'incompatible', issues: ['Sem SKILL.md: não há o que instalar'], changes: [] };
  const a = analyze(files, 'skill');
  const changes: string[] = [];
  const issues: string[] = [];
  if (key !== 'SKILL.md') changes.push(`Renomear "${key}" para "SKILL.md"`);
  const n = typeof a.frontmatter.name === 'string' ? a.frontmatter.name : '';
  if (!n) changes.push('Adicionar o campo "name" ao frontmatter');
  else if (!NAME_RE.test(n) || n.length > 64) changes.push(`Normalizar "name" de "${n}" para "${slugify(n)}"`);
  if (!a.frontmatter.description) changes.push('Adicionar o campo "description" (a partir do primeiro parágrafo)');
  if (p.claudeFields) {
    const used = CLAUDE_ONLY.filter((f) => f in a.frontmatter);
    if (used.length) issues.push(`${p.name} ignora campos exclusivos do Claude Code: ${used.join(', ')}`);
    if (/\$ARGUMENTS\b|\$\{CLAUDE_[A-Z_]+\}/.test(a.body)) issues.push('Usa variáveis de substituição do Claude Code ($ARGUMENTS / ${CLAUDE_…})');
  }
  return { status: changes.length ? 'needs-adaptation' : issues.length ? 'partial' : 'compatible', issues, changes };
}

/** Cópia adaptada (só o SKILL.md muda). null quando o original serve. */
export function adapt(files: Files, slug: string, c: Compat): Files | null {
  if (c.status === 'incompatible' || !c.changes.length) return null;
  const key = skillMdKey(files)!;
  const a = analyze(files, slug);
  let description = typeof a.frontmatter.description === 'string' ? a.frontmatter.description.trim() : '';
  if (!description) description = (a.body.split(/\n\n/).map((s) => s.replace(/^#+\s*/gm, '').trim()).find(Boolean) ?? slug).replace(/\s+/g, ' ');
  const ordered: Record<string, unknown> = { name: slug, description: description.slice(0, 1024) };
  for (const [k, v] of Object.entries(a.frontmatter)) if (!(k in ordered)) ordered[k] = v;
  const out: Files = new Map(files);
  out.delete(key);
  out.set('SKILL.md', bytes(serializeSkillMd(ordered, a.body)));
  return out;
}

/* -------------------------------- GitHub -------------------------------- */

export function parseGitHubUrl(input: string): { owner: string; repo: string; ref: string | null; subpath: string } {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new EngineError(400, 'URL inválida');
  }
  if (url.protocol !== 'https:' || !['github.com', 'www.github.com'].includes(url.hostname)) throw new EngineError(400, 'Use uma URL https://github.com/…');
  const [owner, rawRepo, kind, ref, ...rest] = url.pathname.split('/').filter(Boolean);
  const repo = rawRepo?.replace(/\.git$/, '');
  if (!owner || !repo) throw new EngineError(400, 'URL do GitHub sem dono/repositório');
  if (kind && kind !== 'tree' && kind !== 'blob') throw new EngineError(400, 'Formato de URL do GitHub não suportado');
  let subpath = rest.map(decodeURIComponent).join('/');
  if (kind === 'blob') subpath = subpath.includes('/') ? subpath.slice(0, subpath.lastIndexOf('/')) : '';
  if (subpath.split('/').includes('..')) throw new EngineError(400, 'Caminho inválido na URL');
  return { owner, repo, ref: ref ?? null, subpath };
}

/** Baixa só a pasta pedida, arquivo por arquivo (a API do GitHub e os arquivos brutos aceitam o navegador). */
export async function downloadGitHub(input: string, onProgress: (m: string) => void = () => undefined): Promise<{ files: Files; repository: string; fallbackName: string }> {
  const g = parseGitHubUrl(input);
  const api = `https://api.github.com/repos/${g.owner}/${g.repo}`;
  const gh = async <T>(url: string): Promise<T> => {
    const res = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } });
    if (res.status === 404) throw new EngineError(404, 'Repositório ou referência não encontrados (ou repositório privado)');
    if (res.status === 403 || res.status === 429) throw new EngineError(429, 'Limite de acesso anônimo do GitHub atingido (60 por hora). Tente mais tarde.');
    if (!res.ok) throw new EngineError(502, `GitHub respondeu HTTP ${res.status}`);
    return res.json() as Promise<T>;
  };
  const ref = g.ref ?? (await gh<{ default_branch: string }>(api)).default_branch;
  onProgress('Lendo a estrutura do repositório…');
  const tree = await gh<{ tree: { path: string; type: string; size?: number }[]; truncated: boolean }>(`${api}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  const prefix = g.subpath ? `${g.subpath}/` : '';
  const blobsList = tree.tree.filter((t) => t.type === 'blob' && t.path.startsWith(prefix) && !IGNORED.test(t.path));
  if (!blobsList.length) throw new EngineError(404, g.subpath ? `A pasta "${g.subpath}" não existe no repositório` : 'Repositório vazio');
  // Em repositórios grandes, baixa só as pastas que contêm SKILL.md.
  const skillDirs = new Set(blobsList.filter((t) => /(^|\/)skill\.md$/i.test(t.path)).map((t) => (t.path.includes('/') ? t.path.slice(0, t.path.lastIndexOf('/')) : '')));
  const wanted = blobsList.filter((t) => [...skillDirs].some((d) => d === '' || t.path === d || t.path.startsWith(`${d}/`)));
  if (!wanted.length) throw new EngineError(422, 'Nenhum arquivo SKILL.md foi encontrado nesta origem');
  if (wanted.length > LIMITS.maxFiles) throw new EngineError(413, `Arquivos demais (${wanted.length})`);
  const total = wanted.reduce((a, t) => a + (t.size ?? 0), 0);
  if (total > LIMITS.maxTotalBytes) throw new EngineError(413, 'A origem excede 50 MB');
  const files: Files = new Map();
  let done = 0;
  const queue = [...wanted];
  const worker = async () => {
    for (let t = queue.shift(); t; t = queue.shift()) {
      const res = await fetch(`https://raw.githubusercontent.com/${g.owner}/${g.repo}/${encodeURIComponent(ref)}/${t.path.split('/').map(encodeURIComponent).join('/')}`);
      if (!res.ok) throw new EngineError(502, `Falha ao baixar ${t.path}`);
      const b = new Uint8Array(await res.arrayBuffer());
      if (b.byteLength > LIMITS.maxFileBytes) throw new EngineError(413, `Arquivo grande demais: ${t.path}`);
      files.set(normalizeRelPath(t.path.slice(prefix.length)), b);
      onProgress(`Baixando arquivos (${++done}/${wanted.length})…`);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return { files, repository: `https://github.com/${g.owner}/${g.repo}`, fallbackName: g.subpath.split('/').pop() || g.repo };
}
