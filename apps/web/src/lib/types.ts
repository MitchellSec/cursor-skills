import type { CompatStatus, RiskFinding, RiskLevel, SourceType } from '@cursor/shared';

export type {
  ActivityEntry,
  AgentStatus,
  AiJob,
  AiSettings,
  Classification,
  CompatStatus,
  DashboardSummary,
  DuplicateGroup,
  FileEntry,
  Installation,
  PlatformInfo,
  Project,
  Recommendation,
  RiskFinding,
  Skill,
  SkillPlatformLink,
  SkillVersion,
  SourceType,
} from '@cursor/shared';

export interface CompatResult {
  status: CompatStatus;
  issues: string[];
  changes: string[];
  adaptedPreview?: string | null;
}

export interface ImportCandidate {
  root: string;
  name: string;
  slug: string;
  description: string;
  author: string | null;
  version: string | null;
  license: string | null;
  fileCount: number;
  totalBytes: number;
  structure: { scripts: string[]; references: string[]; assets: string[]; templates: string[]; other: string[] };
  dependencies: string[];
  validation: { errors: string[]; warnings: string[] };
  riskLevel: RiskLevel;
  risks: RiskFinding[];
  duplicateOf: { id: string; name: string; kind: 'identical' | 'same-name' } | null;
  compat: Record<string, CompatResult>;
  /** Pastas com cópias da mesma Skill (uma por IA) agrupadas neste item. */
  variants?: string[];
}

export interface ImportPreview {
  stagingId: string;
  sourceType: SourceType;
  sourceUrl: string | null;
  candidates: ImportCandidate[];
}

export interface InstalledScan {
  slug: string;
  name: string;
  description: string;
  path: string;
  managed: boolean;
  skillId: string | null;
  outdated: boolean;
  /** Skill da biblioteca com o mesmo conteúdo (quando não foi instalada pelo Cursor). */
  inLibrary: string | null;
}

export interface AiStatusResponse {
  reachable: boolean;
  version: string | null;
  models: string[];
  loaded: string[];
  model: string;
  modelInstalled: boolean;
  enabled: boolean;
  settings: import('@cursor/shared').AiSettings;
  pending: number;
  jobs: import('@cursor/shared').AiJob[];
  autopilot: import('@cursor/shared').AutopilotStatus;
}

export interface HistoryEntry {
  id: number;
  skillId: string;
  skillName: string;
  at: string;
  engine: 'ai' | 'rules';
  model: string | null;
  result: import('@cursor/shared').Classification;
  applied: boolean;
}

export interface ExploreReference {
  name: string;
  description: string;
  author: string;
  repository: string;
  importUrl: string;
  license: string;
}

export interface RepoResult {
  fullName: string;
  url: string;
  description: string | null;
  stars: number;
  license: string | null;
  pushedAt: string;
  owner: string;
}

export interface AgentSettings {
  dataDir: string;
  homeDir: string;
  authorizedDirs: string[];
  storage: { blobs: number; bytes: number; backups: number; backupBytes: number };
  allowedOrigins: string[];
  deviceId: string;
}
