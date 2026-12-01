import YAML from 'yaml';

export interface ParsedSkillMd {
  frontmatter: Record<string, unknown>;
  body: string;
  hasFrontmatter: boolean;
  error: string | null;
}

const FM_RE = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

export function parseSkillMd(text: string): ParsedSkillMd {
  const match = FM_RE.exec(text);
  if (!match) return { frontmatter: {}, body: text, hasFrontmatter: false, error: null };
  const body = text.slice(match[0].length);
  try {
    // Esquema "core": sem tags customizadas, sem execução de código.
    const data = YAML.parse(match[1] ?? '', { schema: 'core', maxAliasCount: 50 });
    if (data !== null && (typeof data !== 'object' || Array.isArray(data))) {
      return { frontmatter: {}, body, hasFrontmatter: true, error: 'O frontmatter não é um objeto YAML' };
    }
    return { frontmatter: (data ?? {}) as Record<string, unknown>, body, hasFrontmatter: true, error: null };
  } catch (err) {
    return { frontmatter: {}, body, hasFrontmatter: true, error: `YAML inválido: ${(err as Error).message}` };
  }
}

export function serializeSkillMd(frontmatter: Record<string, unknown>, body: string): string {
  const yaml = YAML.stringify(frontmatter, { lineWidth: 0 }).trimEnd();
  const cleanBody = body.replace(/^\r?\n/, '');
  return `---\n${yaml}\n---\n\n${cleanBody}`;
}

export function fmString(fm: Record<string, unknown>, key: string): string | null {
  const v = fm[key];
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (typeof v === 'number') return String(v);
  return null;
}

export function fmStringList(fm: Record<string, unknown>, key: string): string[] {
  const v = fm[key];
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string').map((s) => s.trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  return [];
}
