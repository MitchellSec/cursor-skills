import { exec, execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { CompatStatus } from '@cursor/shared';
import { slugify } from '@cursor/shared';
import { analyzeSkill, serializeSkillMd, skillMdKey, type FileMap } from '@cursor/skill-engine';

/*
 * Adaptadores de plataforma.
 *
 * Fontes oficiais consultadas em 2026-11-30:
 * - Claude Code:   https://code.claude.com/docs/en/skills          (~/.claude/skills, .claude/skills)
 * - OpenAI Codex:  https://developers.openai.com/codex/skills      ($HOME/.agents/skills, .agents/skills)
 * - Gemini CLI:    https://geminicli.com/docs/cli/skills/          (~/.gemini/skills, .gemini/skills)
 * - Copilot:       https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills
 *                                                                   (~/.copilot/skills, .github/skills)
 * Todas seguem o formato aberto Agent Skills (https://agentskills.io/specification):
 * uma pasta por Skill com SKILL.md contendo frontmatter `name` e `description`.
 */

export interface CompatResult {
  status: CompatStatus;
  issues: string[];
  /** Alterações que a adaptação aplicaria (mostradas ao usuário antes de salvar). */
  changes: string[];
}

export interface AdaptResult extends CompatResult {
  /** null = os arquivos originais servem sem alteração. */
  files: FileMap | null;
}

export interface Detection {
  detected: boolean;
  version: string | null;
  configDir: string | null;
}

export interface PlatformAdapter {
  id: string;
  name: string;
  docsUrl: string | null;
  formatFamily: string;
  builtin: boolean;
  userSkillsDir(home?: string): string | null;
  projectSkillsDir(): string | null;
  /** Diretórios adicionais lidos apenas para detectar Skills já instaladas. */
  legacyDirs(home?: string): string[];
  detect(home?: string): Promise<Detection>;
  check(files: FileMap): CompatResult;
  adapt(files: FileMap, slug: string): AdaptResult;
}

/** Campos de frontmatter específicos do Claude Code, ignorados pelas outras ferramentas. */
const CLAUDE_ONLY_FIELDS = ['allowed-tools', 'model', 'disable-model-invocation', 'user-invocable', 'argument-hint', 'context', 'agent', 'hooks'];
const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function runVersion(binary: string): Promise<string | null> {
  return new Promise((resolve) => {
    // Comando e argumentos são constantes (nunca vêm da interface). No Windows os CLIs são shims .cmd,
    // que exigem shell; sem entrada externa não há risco de injeção.
    const done = (err: Error | null, stdout: string | Buffer) => {
      if (err) return resolve(null);
      const line = String(stdout).trim().split(/\r?\n/)[0] ?? '';
      const m = /\d+\.\d+(\.\d+)?([-.][\w.]+)?/.exec(line);
      resolve(m ? m[0] : line.slice(0, 40) || null);
    };
    const opts = { timeout: 8000, windowsHide: true };
    if (!/^[a-z][a-z0-9-]*$/.test(binary)) return resolve(null);
    if (process.platform === 'win32') exec(`${binary} --version`, opts, done);
    else execFile(binary, ['--version'], opts, done);
  });
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/** Verificação comum do formato Agent Skills. */
function checkAgentSkills(files: FileMap, platformName: string, claudeFieldsMatter: boolean): CompatResult {
  const key = skillMdKey(files);
  const issues: string[] = [];
  const changes: string[] = [];
  if (!key) return { status: 'incompatible', issues: ['Sem SKILL.md: não há o que instalar'], changes };
  const a = analyzeSkill(files, 'skill');
  const fatal = a.validation.errors.filter((e) => !/name|description|frontmatter/i.test(e));
  if (fatal.length) return { status: 'incompatible', issues: fatal, changes };

  if (key !== 'SKILL.md') changes.push(`Renomear "${key}" para "SKILL.md"`);
  const fmName = typeof a.frontmatter.name === 'string' ? a.frontmatter.name : '';
  if (!fmName) changes.push('Adicionar o campo "name" ao frontmatter');
  else if (!NAME_RE.test(fmName) || fmName.length > 64) changes.push(`Normalizar "name" de "${fmName}" para "${slugify(fmName)}"`);
  if (!a.frontmatter.description) changes.push('Adicionar o campo "description" (a partir do primeiro parágrafo)');
  else if (String(a.frontmatter.description).length > 1024) changes.push('Encurtar "description" para 1024 caracteres');

  if (claudeFieldsMatter) {
    const used = CLAUDE_ONLY_FIELDS.filter((f) => f in a.frontmatter);
    if (used.length) issues.push(`${platformName} ignora campos exclusivos do Claude Code: ${used.join(', ')}`);
    if (/\$ARGUMENTS\b|\$\{CLAUDE_[A-Z_]+\}/.test(a.body)) issues.push('Usa variáveis de substituição do Claude Code ($ARGUMENTS / ${CLAUDE_…})');
    if (/^!`[^`]+`/m.test(a.body)) issues.push('Usa injeção dinâmica de comandos (!`…`) do Claude Code');
  }

  const status: CompatStatus = changes.length ? 'needs-adaptation' : issues.length ? 'partial' : 'compatible';
  return { status, issues, changes };
}

/** Adapta somente o SKILL.md (frontmatter). Instruções, scripts e demais arquivos ficam intactos. */
function adaptAgentSkills(files: FileMap, slug: string, check: CompatResult): AdaptResult {
  if (check.status === 'incompatible' || check.changes.length === 0) return { ...check, files: null };
  const key = skillMdKey(files)!;
  const a = analyzeSkill(files, slug);
  const fm: Record<string, unknown> = { ...a.frontmatter };
  fm.name = slug;
  let description = typeof fm.description === 'string' ? fm.description.trim() : '';
  if (!description) {
    const para = a.body.split(/\r?\n\r?\n/).map((s) => s.replace(/^#+\s*/gm, '').trim()).find((s) => s.length > 0) ?? slug;
    description = para.replace(/\s+/g, ' ');
  }
  fm.description = description.slice(0, 1024);
  // Mantém name e description no topo, preservando os demais campos na ordem original.
  const ordered: Record<string, unknown> = { name: fm.name, description: fm.description };
  for (const [k, v] of Object.entries(fm)) if (!(k in ordered)) ordered[k] = v;
  const out: FileMap = new Map(files);
  out.delete(key);
  out.set('SKILL.md', Buffer.from(serializeSkillMd(ordered, a.body), 'utf8'));
  return { ...check, files: out };
}

interface BuiltinSpec {
  id: string;
  name: string;
  binary: string;
  docsUrl: string;
  config: string; // relativo ao home
  user: string; // relativo ao home
  project: string;
  legacy: string[];
  claudeFieldsMatter: boolean;
}

function builtin(spec: BuiltinSpec): PlatformAdapter {
  return {
    id: spec.id,
    name: spec.name,
    docsUrl: spec.docsUrl,
    formatFamily: 'agent-skills',
    builtin: true,
    userSkillsDir: (home = os.homedir()) => path.join(home, ...spec.user.split('/')),
    projectSkillsDir: () => spec.project,
    legacyDirs: (home = os.homedir()) => spec.legacy.map((l) => path.join(home, ...l.split('/'))),
    async detect(home = os.homedir()) {
      const configDir = path.join(home, spec.config);
      const [version, hasConfig] = await Promise.all([runVersion(spec.binary), exists(configDir)]);
      return { detected: Boolean(version) || hasConfig, version, configDir: hasConfig ? configDir : null };
    },
    check: (files) => checkAgentSkills(files, spec.name, spec.claudeFieldsMatter),
    adapt(files, slug) {
      return adaptAgentSkills(files, slug, checkAgentSkills(files, spec.name, spec.claudeFieldsMatter));
    },
  };
}

export const BUILTIN_ADAPTERS: PlatformAdapter[] = [
  builtin({
    id: 'claude-code',
    name: 'Claude Code',
    binary: 'claude',
    docsUrl: 'https://code.claude.com/docs/en/skills',
    config: '.claude',
    user: '.claude/skills',
    project: '.claude/skills',
    legacy: [],
    claudeFieldsMatter: false,
  }),
  builtin({
    id: 'codex',
    name: 'OpenAI Codex',
    binary: 'codex',
    docsUrl: 'https://developers.openai.com/codex/skills',
    config: '.codex',
    user: '.agents/skills',
    project: '.agents/skills',
    legacy: ['.codex/skills'],
    claudeFieldsMatter: true,
  }),
  builtin({
    id: 'gemini-cli',
    name: 'Gemini CLI',
    binary: 'gemini',
    docsUrl: 'https://geminicli.com/docs/cli/skills/',
    config: '.gemini',
    user: '.gemini/skills',
    project: '.gemini/skills',
    legacy: [],
    claudeFieldsMatter: true,
  }),
  builtin({
    id: 'copilot',
    name: 'GitHub Copilot',
    binary: 'copilot',
    docsUrl: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills',
    config: '.copilot',
    user: '.copilot/skills',
    project: '.github/skills',
    legacy: [],
    claudeFieldsMatter: true,
  }),
];

export interface CustomPlatformSpec {
  id: string;
  name: string;
  userSkillsDir: string;
  projectSkillsDir: string | null;
}

/** Plataforma adicionada pelo usuário: assume o formato Agent Skills no diretório informado. */
export function customAdapter(spec: CustomPlatformSpec): PlatformAdapter {
  return {
    id: spec.id,
    name: spec.name,
    docsUrl: null,
    formatFamily: 'agent-skills',
    builtin: false,
    userSkillsDir: () => spec.userSkillsDir,
    projectSkillsDir: () => spec.projectSkillsDir,
    legacyDirs: () => [],
    async detect() {
      const ok = await exists(spec.userSkillsDir);
      return { detected: ok, version: null, configDir: ok ? spec.userSkillsDir : null };
    },
    check: (files) => checkAgentSkills(files, spec.name, true),
    adapt: (files, slug) => adaptAgentSkills(files, slug, checkAgentSkills(files, spec.name, true)),
  };
}
