import { BookOpen, Box, Code2, Database, FlaskConical, Gamepad2, Infinity as InfinityIcon, LayoutTemplate, Palette, Server, ShieldCheck, Smartphone, Sparkles, Workflow, Zap, type LucideIcon } from 'lucide-react';
import type { CompatStatus } from '@cursor/shared';

export interface MapSkill {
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
}
export interface MapRelation {
  source: string;
  target: string;
  kind: 'confirmed' | 'suggested';
  reason: string;
  strength: number;
}
export interface MapData {
  skills: MapSkill[];
  relations: MapRelation[];
  conflicts: { skillIds: string[]; reason: string }[];
}
export interface PackagePreview {
  platformId: string;
  platformName: string;
  categories: string[];
  skills: { id: string; name: string; status: CompatStatus; issues: string[]; changes: string[]; adapted: boolean; license: string | null; riskLevel: string; externalFiles: number }[];
  dependencies: string[];
  conflicts: string[];
  estimatedBytes: number;
  recommendations: { skillId: string; name: string; reasons: string[]; score: number; kind: 'confirmed' | 'suggested' }[];
}
export interface Collection {
  id: string;
  name: string;
  description: string;
  skillIds: string[];
  platformId: string;
  format: 'md' | 'zip';
  includeReferences: boolean;
  createdAt: string;
  updatedAt: string;
}

export const NO_CATEGORY = 'Sem categoria';
export const categoryOf = (s: Pick<MapSkill, 'category'>) => s.category?.trim() || NO_CATEGORY;

/*
 * Cor por categoria: um matiz (oklch) por categoria; a luminosidade vem do tema em CSS
 * (.map-hue), então as cores funcionam no claro e no escuro sem lógica extra.
 */
const KNOWN_HUE: Record<string, number> = {
  Design: 40,
  'UI/UX': 330,
  Frontend: 250,
  Backend: 295,
  'Full Stack': 275,
  'Banco de dados': 210,
  Cibersegurança: 150,
  'Desenvolvimento de jogos': 5,
  DevOps: 85,
  Testes: 120,
  Documentação: 60,
  Produtividade: 180,
  'Inteligência artificial': 320,
  Mobile: 230,
  Automação: 105,
  [NO_CATEGORY]: 260,
};
export function hueOf(category: string): number {
  if (category in KNOWN_HUE) return KNOWN_HUE[category]!;
  let h = 0;
  for (const ch of category) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

const ICONS: [RegExp, LucideIcon][] = [
  [/design|ui\/ux|ux/i, Palette],
  [/frontend|full stack/i, Code2],
  [/backend|api/i, Server],
  [/banco|database|dados/i, Database],
  [/seguran|security/i, ShieldCheck],
  [/jogo|game/i, Gamepad2],
  [/devops|infra/i, InfinityIcon],
  [/teste|test/i, FlaskConical],
  [/document/i, BookOpen],
  [/produtiv/i, Zap],
  [/intelig|ia\b|ai\b/i, Sparkles],
  [/mobile/i, Smartphone],
  [/automa/i, Workflow],
  [/interface|layout/i, LayoutTemplate],
];
export function iconOf(category: string): LucideIcon {
  return ICONS.find(([re]) => re.test(category))?.[1] ?? Box;
}

export const PLATFORM_SHORT: Record<string, string> = { 'claude-code': 'Claude', codex: 'Codex', 'gemini-cli': 'Gemini', copilot: 'Copilot', universal: 'Universal' };
