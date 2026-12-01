import { jaccard } from './similarity.ts';
import { tokenize } from './rules.ts';

/*
 * Relações entre Skills para o Skill Map.
 * - Confirmadas: vêm do conteúdo real (dependência declarada ou menção explícita a outra Skill).
 * - Sugeridas: inferidas pela Cursor Intelligence local (vocabulário, tags e subcategoria em comum).
 * Tudo determinístico, local e barato: roda uma vez por versão da biblioteca, nunca durante a navegação.
 */

export interface RelationInput {
  id: string;
  name: string;
  slug: string;
  description: string;
  body: string;
  tags: string[];
  category: string | null;
  subcategory: string | null;
  dependencies: string[];
}

export interface Relation {
  source: string;
  target: string;
  kind: 'confirmed' | 'suggested';
  reason: string;
  strength: number; // 0..1
}

export interface Conflict {
  skillIds: string[];
  reason: string;
}

/** Áreas que costumam ser usadas juntas (ex.: Design + Frontend numa interface). */
const COMPLEMENTARY: Record<string, string[]> = {
  Design: ['UI/UX', 'Frontend'],
  'UI/UX': ['Design', 'Frontend'],
  Frontend: ['Design', 'UI/UX', 'Testes'],
  Backend: ['Banco de dados', 'Cibersegurança', 'Testes', 'DevOps'],
  'Banco de dados': ['Backend'],
  Cibersegurança: ['Backend', 'DevOps'],
  DevOps: ['Backend', 'Testes'],
  'Desenvolvimento de jogos': ['Design'],
  Testes: ['Frontend', 'Backend'],
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Uma menção só conta quando o identificador é específico o bastante para não ser uma palavra comum. */
function mentionPattern(s: RelationInput): RegExp | null {
  const ids = [s.slug, s.name.toLowerCase()].filter((x) => x.length >= 6 || (x.includes('-') && x.length >= 5));
  if (!ids.length) return null;
  return new RegExp(`(^|[^a-z0-9-])(${[...new Set(ids)].map(escape).join('|')})($|[^a-z0-9-])`, 'i');
}

export function computeRelations(skills: RelationInput[]): { relations: Relation[]; conflicts: Conflict[] } {
  const relations: Relation[] = [];
  const conflicts: Conflict[] = [];
  const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const seen = new Map<string, Relation>();
  const add = (r: Relation) => {
    const k = key(r.source, r.target);
    const prev = seen.get(k);
    // Confirmada prevalece sobre sugerida.
    if (prev && (prev.kind === 'confirmed' || r.kind === 'suggested')) return;
    seen.set(k, r);
  };

  const patterns = new Map(skills.map((s) => [s.id, mentionPattern(s)]));
  for (const a of skills) {
    const deps = a.dependencies.join(' ').toLowerCase();
    const text = `${a.description}\n${a.body.slice(0, 60_000)}`;
    for (const b of skills) {
      if (a.id === b.id) continue;
      const re = patterns.get(b.id);
      if (!re) continue;
      if (re.test(deps)) add({ source: a.id, target: b.id, kind: 'confirmed', reason: `${a.name} declara dependência de ${b.name}`, strength: 1 });
      else if (re.test(text)) add({ source: a.id, target: b.id, kind: 'confirmed', reason: `${a.name} menciona ${b.name} nas instruções`, strength: 0.9 });
    }
  }

  const sets = skills.map((s) => ({
    s,
    t: new Set(tokenize(`${s.name} ${s.description} ${s.tags.join(' ')} ${s.body.slice(0, 8000)}`)),
    head: new Set(tokenize(`${s.name} ${s.description} ${s.tags.join(' ')}`)),
    tags: new Set(s.tags.map((x) => x.toLowerCase())),
  }));
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      const a = sets[i]!;
      const b = sets[j]!;
      const sim = jaccard(a.t, b.t);
      const sharedTags = [...a.tags].filter((t) => b.tags.has(t));
      const sameSub = Boolean(a.s.subcategory && a.s.subcategory === b.s.subcategory);
      if (sim >= 0.6) conflicts.push({ skillIds: [a.s.id, b.s.id], reason: `${a.s.name} e ${b.s.name} são ${Math.round(sim * 100)}% semelhantes: podem ter instruções sobrepostas ou contraditórias` });
      // Instruções muito longas diluem a comparação: o nome, a descrição e as tags também contam.
      const headSim = jaccard(a.head, b.head);
      const ca = a.s.category ?? '';
      const cb = b.s.category ?? '';
      const complementary = Boolean(ca && cb && ca !== cb && (COMPLEMENTARY[ca]?.includes(cb) || COMPLEMENTARY[cb]?.includes(ca)));
      let reason = '';
      if (sim >= 0.2) reason = `Vocabulário em comum (${Math.round(sim * 100)}%)`;
      else if (sharedTags.length >= 2) reason = `Tags em comum: ${sharedTags.slice(0, 3).join(', ')}`;
      else if (sameSub && sim >= 0.1) reason = `Mesma subcategoria (${a.s.subcategory})`;
      else if (headSim >= 0.15) reason = `Descrições parecidas (${Math.round(headSim * 100)}%)`;
      else if (complementary && (headSim >= 0.04 || sharedTags.length >= 1)) reason = `Áreas complementares (${ca} e ${cb})`;
      if (reason) add({ source: a.s.id, target: b.s.id, kind: 'suggested', reason, strength: Math.min(0.85, 0.3 + sim + sharedTags.length * 0.08) });
    }
  }
  relations.push(...seen.values());
  return { relations, conflicts };
}

/** Skills complementares à seleção, a partir das relações (nunca adicionadas sem o usuário pedir). */
export function recommendForSelection(selected: string[], relations: Relation[], limit = 5): { skillId: string; reasons: string[]; score: number; kind: 'confirmed' | 'suggested' }[] {
  const sel = new Set(selected);
  const out = new Map<string, { skillId: string; reasons: string[]; score: number; kind: 'confirmed' | 'suggested' }>();
  for (const r of relations) {
    const pairs: [string, string][] = [
      [r.source, r.target],
      [r.target, r.source],
    ];
    for (const [from, to] of pairs) {
      if (!sel.has(from) || sel.has(to)) continue;
      const cur = out.get(to) ?? { skillId: to, reasons: [], score: 0, kind: r.kind };
      cur.score += r.strength;
      cur.reasons.push(r.reason);
      if (r.kind === 'confirmed') cur.kind = 'confirmed';
      out.set(to, cur);
    }
  }
  return [...out.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}

export const tokensOf = tokenize;
