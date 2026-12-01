import type { DuplicateGroup, Recommendation } from '@cursor/shared';
import { scoreCategories, tokenize } from './rules.ts';

export interface SimilarityDoc {
  id: string;
  name: string;
  description: string;
  body: string;
  tags: string[];
  category: string | null;
  subcategory: string | null;
  contentHash: string;
  installedOn: string[];
}

function tokenSet(d: SimilarityDoc): Set<string> {
  return new Set(tokenize(`${d.name} ${d.description} ${d.tags.join(' ')} ${d.body.slice(0, 8000)}`));
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

/** Agrupa Skills idênticas (mesmo hash) e semelhantes (similaridade de vocabulário). */
export function findDuplicates(docs: SimilarityDoc[], threshold = 0.6): DuplicateGroup[] {
  const groups: DuplicateGroup[] = [];
  const byHash = new Map<string, string[]>();
  for (const d of docs) byHash.set(d.contentHash, [...(byHash.get(d.contentHash) ?? []), d.id]);
  const identical = new Set<string>();
  for (const ids of byHash.values()) {
    if (ids.length > 1) {
      groups.push({ kind: 'identical', similarity: 1, skillIds: ids });
      ids.forEach((i) => identical.add(i));
    }
  }
  const sets = docs.map((d) => ({ d, s: tokenSet(d) }));
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      const a = sets[i]!;
      const b = sets[j]!;
      if (identical.has(a.d.id) && identical.has(b.d.id) && a.d.contentHash === b.d.contentHash) continue;
      const sameName = a.d.name.toLowerCase() === b.d.name.toLowerCase();
      const sim = jaccard(a.s, b.s);
      if (sim >= threshold || (sameName && sim >= 0.3)) {
        groups.push({ kind: 'similar', similarity: Math.round(sim * 100) / 100, skillIds: [a.d.id, b.d.id] });
      }
    }
  }
  return groups;
}

/** Categorias relacionadas: pedir "interface" também traz Design e UI/UX. */
const RELATED: Record<string, string[]> = {
  Frontend: ['Design', 'UI/UX'],
  Design: ['Frontend', 'UI/UX'],
  'UI/UX': ['Design', 'Frontend'],
  Backend: ['Banco de dados', 'Cibersegurança', 'Testes'],
  'Banco de dados': ['Backend'],
  'Full Stack': ['Frontend', 'Backend'],
  'Desenvolvimento de jogos': ['Design'],
};

/**
 * Smart Skill Router (núcleo): recomenda Skills para uma tarefa descrita em linguagem natural.
 * Determinístico, explicável e sem IA: cada recomendação traz os motivos.
 */
export function recommendForTask(task: string, docs: SimilarityDoc[], limit = 8): Recommendation[] {
  const taskTokens = new Set(tokenize(task));
  const cats = scoreCategories(task);
  const catWeight = new Map<string, number>();
  const max = cats[0]?.score ?? 1;
  for (const c of cats) catWeight.set(c.category, c.score / max);
  for (const c of cats.slice(0, 2)) {
    for (const rel of RELATED[c.category] ?? []) {
      if (!catWeight.has(rel)) catWeight.set(rel, 0.4 * (c.score / max));
    }
  }
  const recs: Recommendation[] = [];
  for (const d of docs) {
    const reasons: string[] = [];
    let score = 0;
    // Sem categoria (ainda não organizada), infere o assunto pelo nome e pela descrição.
    const category = d.category ?? scoreCategories(`${d.name} ${d.name} ${d.description}`)[0]?.category ?? null;
    const w = category ? catWeight.get(category) : undefined;
    if (w) {
      score += 0.5 * w;
      reasons.push(d.category ? `Categoria ${category} combina com a tarefa` : `Assunto (${category}) combina com a tarefa`);
    }
    const tagHits = d.tags.filter((t) => taskTokens.has(t.toLowerCase()) || [...taskTokens].some((tt) => tt.length > 3 && t.toLowerCase().includes(tt)));
    if (tagHits.length) {
      score += Math.min(0.3, 0.1 * tagHits.length);
      reasons.push(`Tags: ${tagHits.slice(0, 4).join(', ')}`);
    }
    const docTokens = tokenSet(d);
    let overlap = 0;
    for (const t of taskTokens) if (docTokens.has(t)) overlap++;
    if (overlap) {
      score += Math.min(0.3, overlap / Math.max(4, taskTokens.size));
      if (!tagHits.length) reasons.push(`${overlap} termo(s) da tarefa aparecem na Skill`);
    }
    if (score >= 0.15) recs.push({ skillId: d.id, name: d.name, score: Math.round(score * 100) / 100, reasons, installedOn: d.installedOn });
  }
  return recs.sort((a, b) => b.score - a.score).slice(0, limit);
}
