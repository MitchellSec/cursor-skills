import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { mergeSkillCopies, type FileEntry } from '@cursor/shared';
import { DEFAULT_LIMITS, isIgnoredPath, LimitError, subtree, type FileMap, type Limits } from './archive.ts';
import { fmString, fmStringList, parseSkillMd } from './frontmatter.ts';
import { normalizeRelPath } from './paths.ts';
import { isProbablyText, isScriptPath } from './risk.ts';

export function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export function manifestOf(files: FileMap): FileEntry[] {
  return [...files.entries()]
    .map(([p, b]) => ({ path: p, hash: sha256(b), size: b.byteLength }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** Hash estável do conteúdo completo da Skill (deduplicação). */
export function contentHashOf(manifest: FileEntry[]): string {
  return sha256(manifest.map((f) => `${f.path}\0${f.hash}`).join('\n'));
}

/**
 * Hash que ignora diferenças de fim de linha (CRLF x LF) em arquivos de texto.
 * Serve para reconhecer a mesma Skill vinda de um checkout Git no Windows e de um ZIP do GitHub.
 * Não substitui o contentHashOf, que continua exato para versões e deduplicação.
 */
export function normalizedContentHash(files: FileMap): string {
  const normalized: FileMap = new Map();
  for (const [p, buf] of files) {
    normalized.set(p, isProbablyText(p, buf) && buf.includes(13) ? Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8') : buf);
  }
  return contentHashOf(manifestOf(normalized));
}

/** Localiza diretórios que contêm SKILL.md (case-insensitive no nome do arquivo). */
export function findSkillRoots(files: FileMap): string[] {
  const roots: string[] = [];
  for (const p of files.keys()) {
    const base = p.split('/').pop() ?? '';
    if (base.toLowerCase() === 'skill.md') {
      const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
      roots.push(dir);
    }
  }
  // Remove raízes aninhadas dentro de outra Skill (ex.: exemplos dentro de references/).
  roots.sort((a, b) => a.length - b.length);
  const result: string[] = [];
  for (const r of roots) {
    if (!result.some((outer) => outer === '' || r.startsWith(`${outer}/`))) result.push(r);
  }
  return result;
}

export function skillMdKey(files: FileMap): string | null {
  for (const p of files.keys()) if (!p.includes('/') && p.toLowerCase() === 'skill.md') return p;
  return null;
}

export interface SkillAnalysis {
  name: string;
  description: string;
  author: string | null;
  version: string | null;
  license: string | null;
  tags: string[];
  dependencies: string[];
  allowedTools: string[];
  frontmatter: Record<string, unknown>;
  body: string;
  structure: { scripts: string[]; references: string[]; assets: string[]; templates: string[]; other: string[] };
  validation: { errors: string[]; warnings: string[] };
}

const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Analisa uma Skill (arquivos já relativos à raiz da Skill). Nunca executa nada. */
export function analyzeSkill(files: FileMap, fallbackName: string): SkillAnalysis {
  const key = skillMdKey(files);
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!key) errors.push('Arquivo SKILL.md não encontrado na raiz da Skill');
  if (key && key !== 'SKILL.md') warnings.push(`O arquivo se chama "${key}"; o padrão é "SKILL.md"`);
  const text = key ? (files.get(key) ?? Buffer.alloc(0)).toString('utf8') : '';
  const parsed = parseSkillMd(text);
  if (parsed.error) errors.push(parsed.error);
  if (key && !parsed.hasFrontmatter) errors.push('SKILL.md sem frontmatter YAML (campos name e description)');
  const fm = parsed.frontmatter;
  const metadata = (typeof fm.metadata === 'object' && fm.metadata && !Array.isArray(fm.metadata) ? fm.metadata : {}) as Record<string, unknown>;

  let name = fmString(fm, 'name') ?? '';
  if (!name) {
    errors.push('Campo obrigatório "name" ausente');
    name = fallbackName;
  } else {
    if (name.length > 64) errors.push('"name" deve ter no máximo 64 caracteres');
    if (!NAME_RE.test(name)) warnings.push('"name" fora do padrão Agent Skills (minúsculas, números e hífens)');
  }
  const description = fmString(fm, 'description') ?? '';
  if (!description) errors.push('Campo obrigatório "description" ausente');
  else if (description.length > 1024) errors.push('"description" deve ter no máximo 1024 caracteres');
  if (text.split(/\r?\n/).length > 500) warnings.push('SKILL.md tem mais de 500 linhas; considere mover detalhes para references/');

  const structure = { scripts: [] as string[], references: [] as string[], assets: [] as string[], templates: [] as string[], other: [] as string[] };
  for (const p of files.keys()) {
    if (p === key) continue;
    const top = p.split('/')[0]?.toLowerCase();
    if (top === 'scripts' || (isScriptPath(p) && !p.includes('/'))) structure.scripts.push(p);
    else if (top === 'references' || top === 'reference' || top === 'docs') structure.references.push(p);
    else if (top === 'assets') structure.assets.push(p);
    else if (top === 'templates') structure.templates.push(p);
    else structure.other.push(p);
  }

  const deps = new Set<string>(fmStringList(fm, 'dependencies'));
  const pkg = files.get('package.json');
  if (pkg) {
    try {
      const json = JSON.parse(pkg.toString('utf8')) as { dependencies?: Record<string, string> };
      for (const d of Object.keys(json.dependencies ?? {})) deps.add(`npm:${d}`);
    } catch {
      warnings.push('package.json inválido');
    }
  }
  for (const reqName of ['requirements.txt', 'scripts/requirements.txt']) {
    const req = files.get(reqName);
    if (req) {
      for (const line of req.toString('utf8').split(/\r?\n/)) {
        const m = /^([A-Za-z0-9_.-]+)/.exec(line.trim());
        if (m?.[1] && !line.trim().startsWith('#')) deps.add(`pip:${m[1]}`);
      }
    }
  }
  const compat = fmString(fm, 'compatibility');
  if (compat) deps.add(compat);

  return {
    name,
    description,
    author: fmString(fm, 'author') ?? fmString(metadata, 'author'),
    version: fmString(fm, 'version') ?? fmString(metadata, 'version'),
    license: fmString(fm, 'license'),
    tags: [...new Set([...fmStringList(fm, 'tags'), ...fmStringList(metadata, 'tags')])].slice(0, 20),
    dependencies: [...deps].slice(0, 100),
    allowedTools: fmStringList(fm, 'allowed-tools'),
    frontmatter: fm,
    body: parsed.body,
    structure,
    validation: { errors, warnings },
  };
}

/** Lê uma pasta local com limites. Ignora links simbólicos e pastas de dependências. */
export async function readFolder(root: string, limits: Limits = DEFAULT_LIMITS): Promise<FileMap> {
  const files: FileMap = new Map();
  let total = 0;
  const base = path.resolve(root);
  const stat = await fs.lstat(base);
  if (!stat.isDirectory()) throw new Error('O caminho informado não é uma pasta');

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > 12) return;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      const rel = path.relative(base, abs).split(path.sep).join('/');
      if (isIgnoredPath(rel)) continue;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        await walk(abs, depth + 1);
      } else if (entry.isFile()) {
        if (files.size >= limits.maxFiles) throw new LimitError(`A pasta contém mais de ${limits.maxFiles} arquivos`);
        const st = await fs.stat(abs);
        if (st.size > limits.maxFileBytes) throw new LimitError(`Arquivo grande demais: ${rel}`);
        total += st.size;
        if (total > limits.maxTotalBytes) throw new LimitError('A pasta excede o tamanho máximo permitido');
        files.set(normalizeRelPath(rel), await fs.readFile(abs));
      }
    }
  }
  await walk(base, 0);
  return files;
}

export interface SkillCandidate {
  root: string;
  files: FileMap;
  analysis: SkillAnalysis;
  /** Outras pastas da origem com cópias da mesma Skill (uma por IA), agrupadas nesta. */
  variants: string[];
}

/**
 * Separa um conjunto de arquivos (repositório, ZIP) nas Skills que ele contém.
 * Cópias da mesma Skill em pastas de várias IAs viram um único candidato.
 */
export function splitSkills(all: FileMap, fallbackName: string): SkillCandidate[] {
  const raw = findSkillRoots(all).map((root) => {
    const files = subtree(all, root);
    const name = root ? (root.split('/').pop() ?? fallbackName) : fallbackName;
    const analysis = analyzeSkill(files, name);
    return { root, files, analysis, name: analysis.name };
  });
  return mergeSkillCopies(raw).map(({ name: _n, ...c }) => c);
}
