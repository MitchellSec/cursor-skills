import type { AiClassification } from '@cursor/shared';

interface CategoryRule {
  category: string;
  keywords: Record<string, number>;
  subcategories: { name: string; keywords: string[] }[];
}

/*
 * Classificador determinístico por palavras-chave (português e inglês).
 * Usado quando o Ollama está indisponível e como sinal auxiliar nas recomendações.
 */
const RULES: CategoryRule[] = [
  {
    category: 'Design',
    keywords: { design: 3, typography: 3, tipografia: 3, visual: 2, aesthetic: 3, estética: 3, color: 2, palette: 3, paleta: 3, polish: 2, refinamento: 2, brand: 2, layout: 2, motion: 2, animation: 2, animação: 2, critique: 2 },
    subcategories: [
      { name: 'UI/UX', keywords: ['ux', 'usability', 'usabilidade', 'interface', 'accessibility', 'acessibilidade', 'critique'] },
      { name: 'Identidade visual', keywords: ['brand', 'marca', 'logo', 'identity', 'palette'] },
      { name: 'Motion', keywords: ['motion', 'animation', 'animação', 'transition'] },
    ],
  },
  {
    category: 'Frontend',
    keywords: { frontend: 4, 'front-end': 4, react: 3, vue: 3, svelte: 3, angular: 3, css: 3, tailwind: 3, html: 2, component: 2, componente: 2, responsive: 2, responsivo: 2, interface: 2, 'web app': 2, browser: 1, jsx: 2, nextjs: 3, 'next.js': 3, vite: 2 },
    subcategories: [
      { name: 'Design de interfaces', keywords: ['interface', 'ui', 'design', 'visual'] },
      { name: 'Componentes', keywords: ['component', 'componente', 'design system'] },
      { name: 'Frameworks', keywords: ['react', 'vue', 'svelte', 'angular', 'next'] },
    ],
  },
  {
    category: 'UI/UX',
    keywords: { ux: 4, usability: 3, usabilidade: 3, accessibility: 3, acessibilidade: 3, wcag: 4, 'user research': 3, wireframe: 3, onboarding: 2, microcopy: 3 },
    subcategories: [
      { name: 'Acessibilidade', keywords: ['accessibility', 'acessibilidade', 'wcag', 'a11y'] },
      { name: 'Pesquisa', keywords: ['research', 'pesquisa', 'interview'] },
    ],
  },
  {
    category: 'Backend',
    keywords: { backend: 4, 'back-end': 4, api: 3, rest: 3, graphql: 3, server: 2, servidor: 2, endpoint: 3, fastify: 3, express: 3, django: 3, flask: 3, fastapi: 3, microservice: 3, authentication: 2, autenticação: 2, node: 2 },
    subcategories: [
      { name: 'APIs', keywords: ['api', 'rest', 'graphql', 'endpoint'] },
      { name: 'Arquitetura', keywords: ['architecture', 'arquitetura', 'microservice', 'pattern'] },
      { name: 'Autenticação', keywords: ['auth', 'oauth', 'jwt', 'login'] },
    ],
  },
  {
    category: 'Banco de dados',
    keywords: { database: 4, 'banco de dados': 4, sql: 4, postgres: 4, postgresql: 4, mysql: 4, sqlite: 4, mongodb: 4, schema: 2, migration: 3, migração: 3, query: 2, supabase: 3, prisma: 3, index: 1 },
    subcategories: [
      { name: 'SQL', keywords: ['sql', 'postgres', 'mysql', 'sqlite'] },
      { name: 'Modelagem', keywords: ['schema', 'model', 'modelagem'] },
    ],
  },
  {
    category: 'Cibersegurança',
    keywords: { security: 4, segurança: 4, vulnerability: 4, vulnerabilidade: 4, pentest: 4, owasp: 4, xss: 4, csrf: 4, injection: 3, injeção: 3, threat: 3, auditoria: 2, audit: 2, encryption: 3, secrets: 2, ctf: 3 },
    subcategories: [
      { name: 'Revisão de segurança', keywords: ['review', 'audit', 'auditoria'] },
      { name: 'Testes de intrusão', keywords: ['pentest', 'ctf', 'exploit'] },
    ],
  },
  {
    category: 'Desenvolvimento de jogos',
    keywords: { game: 4, jogo: 4, gamedev: 4, unity: 4, godot: 4, unreal: 4, 'level design': 4, sprite: 3, player: 2, gameplay: 4, phaser: 4 },
    subcategories: [
      { name: 'Game Design', keywords: ['game design', 'mechanic', 'mecânica'] },
      { name: 'Level Design', keywords: ['level'] },
      { name: 'Arquitetura de jogos', keywords: ['engine', 'architecture', 'ecs'] },
    ],
  },
  {
    category: 'DevOps',
    keywords: { devops: 4, docker: 4, kubernetes: 4, k8s: 4, 'ci/cd': 4, pipeline: 3, deploy: 3, terraform: 4, infrastructure: 3, infraestrutura: 3, aws: 3, vercel: 2, 'github actions': 4, monitoring: 2 },
    subcategories: [
      { name: 'CI/CD', keywords: ['ci', 'pipeline', 'actions'] },
      { name: 'Contêineres', keywords: ['docker', 'kubernetes', 'k8s'] },
      { name: 'Infraestrutura', keywords: ['terraform', 'aws', 'cloud'] },
    ],
  },
  {
    category: 'Testes',
    keywords: { test: 3, testing: 4, teste: 3, testes: 4, vitest: 4, jest: 4, playwright: 4, cypress: 4, e2e: 4, tdd: 4, 'unit test': 4, coverage: 3, qa: 3 },
    subcategories: [
      { name: 'Testes unitários', keywords: ['unit', 'vitest', 'jest'] },
      { name: 'Testes E2E', keywords: ['e2e', 'playwright', 'cypress'] },
    ],
  },
  {
    category: 'Documentação',
    keywords: { documentation: 4, documentação: 4, docs: 3, readme: 4, docstring: 3, changelog: 3, 'technical writing': 4, guide: 2, guia: 2, markdown: 2 },
    subcategories: [{ name: 'Documentação técnica', keywords: ['api', 'readme', 'technical'] }],
  },
  {
    category: 'Produtividade',
    keywords: { productivity: 4, produtividade: 4, workflow: 3, git: 2, commit: 3, 'code review': 3, refactor: 3, refatoração: 3, 'clean code': 3, planning: 2, notes: 2 },
    subcategories: [
      { name: 'Fluxo de trabalho', keywords: ['workflow', 'git', 'commit'] },
      { name: 'Qualidade de código', keywords: ['review', 'refactor', 'clean'] },
    ],
  },
  {
    category: 'Inteligência artificial',
    keywords: { llm: 4, 'machine learning': 4, prompt: 3, embedding: 4, rag: 4, agent: 2, agente: 2, openai: 3, anthropic: 3, ollama: 4, model: 1, pytorch: 4, 'fine-tuning': 4 },
    subcategories: [
      { name: 'LLMs', keywords: ['llm', 'prompt', 'model'] },
      { name: 'Agentes', keywords: ['agent', 'agente', 'tool'] },
    ],
  },
  {
    category: 'Mobile',
    keywords: { mobile: 4, ios: 4, android: 4, 'react native': 4, flutter: 4, swift: 3, swiftui: 4, kotlin: 3, 'jetpack compose': 4, expo: 3 },
    subcategories: [
      { name: 'iOS', keywords: ['ios', 'swift', 'swiftui'] },
      { name: 'Android', keywords: ['android', 'kotlin', 'compose'] },
      { name: 'Multiplataforma', keywords: ['flutter', 'react native', 'expo'] },
    ],
  },
  {
    category: 'Automação',
    keywords: { automation: 4, automação: 4, script: 2, scraping: 3, cron: 3, bot: 3, 'n8n': 4, zapier: 4, spreadsheet: 2, excel: 2, pdf: 2 },
    subcategories: [
      { name: 'Scripts', keywords: ['script', 'bash', 'powershell'] },
      { name: 'Documentos', keywords: ['pdf', 'excel', 'docx', 'spreadsheet'] },
    ],
  },
];

export const STOPWORDS = new Set(
  'a o e de da do das dos em um uma para por com que se no na nos nas ao the and of to in for on with is are be this that use when it as an or by from at your you skill skills'.split(' '),
);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9+#./-]+/)
    .map((t) => t.replace(/^[./-]+|[./-]+$/g, ''))
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

function normalize(text: string): string {
  return ` ${text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ')} `;
}

function countHits(haystack: string, keyword: string): number {
  const k = keyword.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  const re = new RegExp(`[^a-z0-9]${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^a-z0-9]`, 'g');
  return (haystack.match(re) ?? []).length;
}

export interface CategoryScore {
  category: string;
  score: number;
  matched: string[];
}

export function scoreCategories(text: string): CategoryScore[] {
  const hay = normalize(text);
  return RULES.map((rule) => {
    let score = 0;
    const matched: string[] = [];
    for (const [kw, weight] of Object.entries(rule.keywords)) {
      const hits = countHits(hay, kw);
      if (hits) {
        score += weight * Math.min(hits, 4);
        matched.push(kw);
      }
    }
    return { category: rule.category, score, matched };
  })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
}

/** Classifica uma Skill sem IA. O nome e a descrição pesam mais que o corpo. */
export function classifyByRules(input: { name: string; description: string; body: string; tags?: string[] }): AiClassification {
  const head = `${input.name} ${input.name} ${input.description} ${input.description} ${(input.tags ?? []).join(' ')}`;
  const text = `${head} ${input.body.slice(0, 20000)}`;
  const scores = scoreCategories(text);
  const top = scores[0];
  const category = top?.category ?? 'Outras';
  const rule = RULES.find((r) => r.category === category);
  const hay = normalize(text);
  let subcategory: string | null = null;
  let best = 0;
  for (const sub of rule?.subcategories ?? []) {
    const s = sub.keywords.reduce((acc, k) => acc + countHits(hay, k), 0);
    if (s > best) {
      best = s;
      subcategory = sub.name;
    }
  }
  const tags = [...new Set([...(input.tags ?? []), ...scores.slice(0, 3).flatMap((s) => s.matched.slice(0, 3))])]
    .map((t) => t.toLowerCase())
    .slice(0, 8);
  const firstSentence = input.description.split(/(?<=[.!?])\s/)[0] ?? input.description;
  const total = scores.reduce((a, s) => a + s.score, 0) || 1;
  return {
    summary: (firstSentence || input.name).slice(0, 280),
    category,
    subcategory,
    tags,
    purpose: input.description.slice(0, 400),
    confidence: top ? Math.min(0.9, Math.round((top.score / total) * 100) / 100) : 0.1,
  };
}

export const RULE_CATEGORIES = RULES.map((r) => r.category);
