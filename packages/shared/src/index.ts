import { z } from 'zod';

/* ------------------------------------------------------------------ */
/* Plataformas                                                         */
/* ------------------------------------------------------------------ */

export const BUILTIN_PLATFORM_IDS = ['claude-code', 'codex', 'gemini-cli', 'copilot'] as const;
export const PlatformId = z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/);
export type PlatformId = z.infer<typeof PlatformId>;

export const CompatStatus = z.enum([
  'compatible',
  'needs-adaptation',
  'partial',
  'incompatible',
  'unverified',
]);
export type CompatStatus = z.infer<typeof CompatStatus>;

export const COMPAT_LABEL: Record<CompatStatus, string> = {
  compatible: 'Compatível',
  'needs-adaptation': 'Necessita adaptação',
  partial: 'Compatibilidade parcial',
  incompatible: 'Não compatível',
  unverified: 'Ainda não verificada',
};

export interface PlatformInfo {
  id: string;
  name: string;
  builtin: boolean;
  /** Diretório de Skills do usuário (escopo pessoal). */
  userSkillsDir: string | null;
  /** Diretório relativo de Skills dentro de um projeto. */
  projectSkillsDir: string | null;
  configDir: string | null;
  detected: boolean;
  version: string | null;
  docsUrl: string | null;
  /** Plataformas que leem os mesmos arquivos (formato idêntico). */
  formatFamily: string;
}

/* ------------------------------------------------------------------ */
/* Skills                                                              */
/* ------------------------------------------------------------------ */

export const SourceType = z.enum(['github', 'git', 'zip', 'folder', 'skill-md', 'detected', 'manual']);
export type SourceType = z.infer<typeof SourceType>;

export const SOURCE_LABEL: Record<SourceType, string> = {
  github: 'GitHub',
  git: 'Repositório Git',
  zip: 'Arquivo ZIP',
  folder: 'Pasta local',
  'skill-md': 'Arquivo SKILL.md',
  detected: 'Detectada no computador',
  manual: 'Criada manualmente',
};

export interface FileEntry {
  path: string; // POSIX, relativo à raiz da Skill
  hash: string; // sha256 hex
  size: number;
}

export type RiskLevel = 'none' | 'low' | 'medium' | 'high';

export interface RiskFinding {
  level: Exclude<RiskLevel, 'none'>;
  rule: string;
  message: string;
  file: string;
  line: number | null;
  excerpt: string | null;
}

export interface SkillPlatformLink {
  platformId: string;
  status: CompatStatus;
  /** null = reutiliza os arquivos originais sem cópia. */
  adaptedManifest: FileEntry[] | null;
  changes: string[];
  issues: string[];
  savedAt: string;
}

export interface Installation {
  id: string;
  skillId: string;
  platformId: string;
  scope: 'user' | 'project';
  projectId: string | null;
  path: string;
  versionNo: number;
  deviceId: string;
  installedAt: string;
}

export interface Skill {
  id: string;
  slug: string;
  name: string;
  description: string;
  summary: string | null;
  author: string | null;
  category: string | null;
  subcategory: string | null;
  tags: string[];
  sourceType: SourceType;
  sourceUrl: string | null;
  repository: string | null;
  version: string | null;
  license: string | null;
  dependencies: string[];
  favorite: boolean;
  classifiedBy: 'ai' | 'rules' | 'user' | null;
  riskLevel: RiskLevel;
  risks: RiskFinding[];
  contentHash: string;
  currentVersion: number;
  files: FileEntry[];
  platforms: SkillPlatformLink[];
  installations: Installation[];
  importedAt: string;
  updatedAt: string;
}

export interface SkillVersion {
  versionNo: number;
  createdAt: string;
  note: string;
  contentHash: string;
  files: FileEntry[];
}

/* ------------------------------------------------------------------ */
/* Entradas da API (validadas com Zod no agente)                       */
/* ------------------------------------------------------------------ */

const safeText = (max: number) => z.string().trim().max(max);

export const ImportRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('github'), url: z.string().url().max(500) }),
  z.object({ type: z.literal('git'), url: z.string().max(500) }),
  z.object({ type: z.literal('folder'), path: z.string().min(1).max(1000) }),
  z.object({
    type: z.literal('manual'),
    name: safeText(64).min(1),
    description: safeText(1024).min(1),
    body: z.string().max(200_000),
  }),
]);
export type ImportRequest = z.infer<typeof ImportRequest>;

export const SkillPatch = z.object({
  name: safeText(64).min(1).optional(),
  description: safeText(1024).optional(),
  author: safeText(200).nullable().optional(),
  category: safeText(60).nullable().optional(),
  subcategory: safeText(60).nullable().optional(),
  tags: z.array(safeText(40).min(1)).max(30).optional(),
  favorite: z.boolean().optional(),
  license: safeText(100).nullable().optional(),
  version: safeText(40).nullable().optional(),
});
export type SkillPatch = z.infer<typeof SkillPatch>;

export const SaveToPlatformsRequest = z.object({
  platformIds: z.array(PlatformId).min(1).max(20),
});

export const InstallRequest = z.object({
  platformId: PlatformId,
  scope: z.enum(['user', 'project']).default('user'),
  projectId: z.string().max(64).nullable().optional(),
  confirmOverwrite: z.boolean().default(false),
});

export const FileWriteRequest = z.object({
  path: z.string().min(1).max(300),
  content: z.string().max(2_000_000),
  note: safeText(200).optional(),
});

/* ------------------------------------------------------------------ */
/* Cursor Intelligence                                                 */
/* ------------------------------------------------------------------ */

export const DEFAULT_CATEGORIES = [
  'Frontend',
  'Backend',
  'Full Stack',
  'UI/UX',
  'Design',
  'Banco de dados',
  'Cibersegurança',
  'Desenvolvimento de jogos',
  'DevOps',
  'Testes',
  'Documentação',
  'Produtividade',
  'Inteligência artificial',
  'Mobile',
  'Automação',
] as const;

/** Resposta estruturada esperada do modelo local. Validada antes de qualquer uso. */
export const AiClassification = z.object({
  summary: z.string().trim().min(1).max(280),
  category: z.string().trim().min(1).max(60),
  subcategory: z.string().trim().max(60).nullable().default(null),
  tags: z.array(z.string().trim().min(1).max(40)).max(10),
  purpose: z.string().trim().max(400).default(''),
  confidence: z.number().min(0).max(1).default(0.5),
});
export type AiClassification = z.infer<typeof AiClassification>;

export interface Classification extends AiClassification {
  engine: 'ai' | 'rules';
  model: string | null;
}

export interface AiSettings {
  enabled: boolean;
  baseUrl: string;
  model: string;
  /** Segundos que o modelo permanece carregado após a tarefa. 0 = descarrega na hora. */
  keepAliveSeconds: number;
  economyMode: boolean;
  maxConcurrent: number;
  /** Piloto automático: inicia o Ollama, baixa o modelo que faltar e organiza Skills pendentes sozinho. */
  autoManage: boolean;
}

export type AutopilotState = 'idle' | 'starting-ollama' | 'pulling-model' | 'organizing' | 'ready' | 'ollama-missing' | 'error';
export interface AutopilotStatus {
  state: AutopilotState;
  message: string;
  progress: number | null; // 0..1 no download do modelo
  updatedAt: string;
}

export const AiSettingsPatch = z.object({
  enabled: z.boolean().optional(),
  baseUrl: z
    .string()
    .url()
    .refine((u) => /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(u), 'O Ollama deve rodar localmente')
    .optional(),
  model: z.string().regex(/^[a-zA-Z0-9._:/-]{1,80}$/).optional(),
  keepAliveSeconds: z.number().int().min(0).max(3600).optional(),
  economyMode: z.boolean().optional(),
  maxConcurrent: z.number().int().min(1).max(2).optional(),
  autoManage: z.boolean().optional(),
});

export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
export interface AiJob {
  id: string;
  kind: 'classify' | 'reorganize';
  skillId: string | null;
  status: JobStatus;
  progress: number;
  total: number;
  engine: 'ai' | 'rules' | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface Recommendation {
  skillId: string;
  name: string;
  score: number;
  reasons: string[];
  installedOn: string[];
}

export interface DuplicateGroup {
  kind: 'identical' | 'similar';
  similarity: number;
  skillIds: string[];
}

/* ------------------------------------------------------------------ */
/* Projetos                                                            */
/* ------------------------------------------------------------------ */

export interface Project {
  id: string;
  name: string;
  path: string;
  languages: string[];
  frameworks: string[];
  dependencies: string[];
  gitRemote: string | null;
  platforms: string[];
  skillIds: string[];
  createdAt: string;
}

export const ProjectCreate = z.object({ path: z.string().min(1).max(1000) });
export const ProjectSkillsUpdate = z.object({ skillIds: z.array(z.string().max(64)).max(500) });

export interface ActivityEntry {
  id: number;
  at: string;
  kind: string;
  message: string;
  skillId: string | null;
}

export interface AgentStatus {
  version: string;
  deviceId: string;
  dataDir: string;
  platform: string;
  uptimeSeconds: number;
  ai: { enabled: boolean; reachable: boolean; model: string; modelInstalled: boolean; loaded: boolean };
  cloud: { configured: boolean };
}

export interface DashboardSummary {
  totalSkills: number;
  installedSkills: number;
  configuredPlatforms: number;
  detectedPlatforms: number;
  pendingAnalysis: number;
  favorites: number;
  riskySkills: number;
  recent: Pick<Skill, 'id' | 'name' | 'category' | 'importedAt' | 'sourceType'>[];
  activity: ActivityEntry[];
}

export function slugify(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 64)
    .replace(/-+$/g, '');
}

/* ------------------------------------------------------------------ */
/* Agrupamento de cópias da mesma Skill dentro de uma origem           */
/* ------------------------------------------------------------------ */

/** Pastas de teste/exemplo: Skills ali dentro são fixtures, não a Skill do repositório. */
const FIXTURE_SEGMENT = /^(tests?|__tests__|spec|fixtures?|__fixtures__|examples?|samples?)$/i;

function isFixtureRoot(root: string): boolean {
  return root.split('/').some((seg) => FIXTURE_SEGMENT.test(seg));
}

/**
 * Preferência da cópia "principal" quando uma origem traz a mesma Skill várias vezes
 * (ex.: .claude/skills/x, .cursor/skills/x, .gemini/skills/x...). Menor = melhor.
 */
function rootRank(root: string): number {
  if (root === '') return 0;
  const top = root.split('/')[0]!;
  if (top === 'skills' || top === 'source' || top === 'src') return 1;
  if (top === '.agents' || top === '.agent') return 2;
  if (top === '.claude') return 3;
  if (top === 'plugin') return 4;
  if (!top.startsWith('.')) return 5;
  return 6;
}

/**
 * Junta as cópias da mesma Skill (mesmo nome) que uma origem traz em várias pastas,
 * uma por IA, e devolve só uma por nome. Pastas de teste/exemplo são ignoradas quando
 * existe alguma Skill fora delas. `variants` lista as pastas das cópias deixadas de lado.
 */
export function mergeSkillCopies<T extends { root: string; name: string }>(cands: T[]): (T & { variants: string[] })[] {
  const real = cands.filter((c) => !isFixtureRoot(c.root));
  const pool = real.length ? real : cands;
  const groups = new Map<string, T[]>();
  for (const c of pool) {
    const key = slugify(c.name) || c.root;
    const g = groups.get(key);
    if (g) g.push(c);
    else groups.set(key, [c]);
  }
  return [...groups.values()].map((g) => {
    const sorted = [...g].sort((a, b) => rootRank(a.root) - rootRank(b.root) || a.root.length - b.root.length || a.root.localeCompare(b.root));
    const [main, ...rest] = sorted;
    return { ...main!, variants: rest.map((r) => r.root) };
  });
}
