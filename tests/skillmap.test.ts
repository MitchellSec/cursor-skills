import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { computeRelations, recommendForSelection } from '@cursor/ai-engine';
import { buildBundle, bundleFileName, safeBundlePath, type BundleSkill } from '@cursor/skill-engine';
import type { Skill } from '@cursor/shared';
import { loadConfig } from '../apps/agent/src/config.ts';
import { buildAgent, type Agent } from '../apps/agent/src/server.ts';

const enc = new TextEncoder();
const dec = new TextDecoder();

function bskill(over: Omit<Partial<BundleSkill>, 'files'> & { id: string; name: string; files: Record<string, string> }): BundleSkill {
  return {
    slug: over.name.toLowerCase().replace(/\s+/g, '-'), description: `${over.name} desc`, summary: null, category: 'Design', subcategory: null, tags: [], author: null, license: 'MIT', version: null,
    repository: null, sourceUrl: null, dependencies: [], riskLevel: 'none', risks: [], compat: { status: 'compatible', issues: [], changes: [] }, adapted: false,
    ...over,
    files: new Map(Object.entries(over.files).map(([k, v]) => [k, enc.encode(v)])),
  } as BundleSkill;
}

describe('relações entre Skills', () => {
  const base = { tags: [], category: null, subcategory: null, dependencies: [] as string[] };
  const skills = [
    { ...base, id: 'a', name: 'impeccable', slug: 'impeccable', description: 'Design de interfaces', body: 'Combine com frontend-design para componentes.' },
    { ...base, id: 'b', name: 'frontend-design', slug: 'frontend-design', description: 'Interfaces frontend', body: 'Componentes visuais.' },
    { ...base, id: 'c', name: 'api-segura', slug: 'api-segura', description: 'API REST', body: 'JWT', dependencies: ['impeccable'] },
    { ...base, id: 'd', name: 'tema', slug: 'tema', description: 'x', body: 'tema' },
  ];

  it('confirma menção explícita e dependência declarada, sem confundir palavras curtas', () => {
    const { relations } = computeRelations(skills);
    const ab = relations.find((r) => [r.source, r.target].sort().join() === 'a,b');
    expect(ab?.kind).toBe('confirmed');
    expect(ab?.reason).toMatch(/menciona/);
    const ca = relations.find((r) => [r.source, r.target].sort().join() === 'a,c');
    expect(ca?.reason).toMatch(/dependência/);
    expect(relations.some((r) => r.source === 'd' || r.target === 'd')).toBe(false);
  });

  it('recomenda complementares sem incluir as já selecionadas', () => {
    const { relations } = computeRelations(skills);
    const recs = recommendForSelection(['a'], relations);
    expect(recs.map((r) => r.skillId)).toEqual(expect.arrayContaining(['b', 'c']));
    expect(recs.some((r) => r.skillId === 'a')).toBe(false);
  });
});

describe('geração de pacotes', () => {
  const skills = [
    bskill({ id: '1', name: 'Impeccable', category: 'Design', files: { 'SKILL.md': '---\nname: impeccable\ndescription: Design\n---\n# Regra essencial X\n', 'references/guia.md': '# Guia completo', 'scripts/run.sh': 'echo 1', '.env': 'TOKEN=abc', 'tool.exe': 'MZ' } }),
    bskill({ id: '2', name: 'Frontend Design', category: 'Frontend', license: null, files: { 'SKILL.md': '---\nname: frontend-design\ndescription: UI\n---\n# Outra regra\n' } }),
  ];
  const opts = { name: 'Frontend', description: 'Pacote de UI', platformId: 'claude-code', platformName: 'Claude Code', includeReferences: true, relations: [{ source: '1', target: '2', kind: 'suggested' as const, reason: 'Vocabulário em comum' }], conflicts: [], generatedAt: '2026-12-01T00:00:00.000Z' };

  it('nomeia os arquivos como no briefing', () => {
    expect(bundleFileName(skills, 'Frontend', 'claude-code', 'zip')).toBe('cursor-frontend-claude.zip');
    expect(bundleFileName(skills, 'Frontend', 'claude-code', 'md')).toBe('cursor-frontend-skills.md');
  });

  it('Markdown consolidado traz o SKILL.md completo, referências, avisos e omite credenciais', () => {
    const r = buildBundle(skills, { ...opts, format: 'md' });
    const md = dec.decode(r.data);
    expect(md).toContain('# Regra essencial X');
    expect(md).toContain('# Outra regra');
    expect(md).toContain('# Guia completo');
    expect(md).toContain('<!-- cursor:skill:start impeccable -->');
    expect(md).toContain('não funcionam só com este documento');
    expect(md).toContain('não declarada');
    expect(md).toContain('relação sugerida pela Cursor Intelligence');
    expect(md).not.toContain('TOKEN=abc');
    expect(r.omitted.map((o) => o.path).sort()).toEqual(['.env', 'tool.exe']);
  });

  it('ZIP segue a estrutura da IA e inclui manifesto, README e instruções', () => {
    const r = buildBundle(skills, { ...opts, format: 'zip' });
    const z = unzipSync(r.data);
    const names = Object.keys(z).sort();
    expect(names).toEqual(expect.arrayContaining(['.claude/skills/impeccable/SKILL.md', '.claude/skills/impeccable/scripts/run.sh', '.claude/skills/frontend-design/SKILL.md', 'CLAUDE.md', 'README-INSTALACAO.md', 'cursor-manifest.json']));
    expect(names.some((n) => n.includes('.env') || n.endsWith('.exe'))).toBe(false);
    const manifest = JSON.parse(dec.decode(z['cursor-manifest.json']!));
    expect(manifest.skills).toHaveLength(2);
    expect(dec.decode(z['CLAUDE.md']!)).toContain('Use **Impeccable** quando');
  });

  it('bloqueia caminhos perigosos', () => {
    expect(safeBundlePath('../fora')).toBeNull();
    expect(safeBundlePath('C:/x')).toBeNull();
    expect(safeBundlePath('a/./b')).toBe('a/b');
    const evil = bskill({ id: '3', name: 'Evil', files: { 'SKILL.md': 'x', '../../escape.txt': 'x' } });
    const r = buildBundle([evil], { ...opts, format: 'zip' });
    expect(Object.keys(unzipSync(r.data)).some((n) => n.includes('..'))).toBe(false);
    expect(r.omitted[0]?.reason).toMatch(/inválido/);
  });

  it('universal usa a pasta skills/ e não promete ativação automática', () => {
    const z = unzipSync(buildBundle(skills, { ...opts, platformId: 'universal', platformName: 'Universal', format: 'zip' }).data);
    expect(Object.keys(z)).toContain('skills/impeccable/SKILL.md');
    expect(dec.decode(z['INSTRUCOES.md']!)).toContain('não ativa Skills automaticamente');
  });
});

describe('API do Skill Map', () => {
  let tmp: string;
  let agent: Agent;
  const ids: string[] = [];
  const call = async <T = unknown>(method: string, url: string, body?: unknown) => {
    const res = await agent.app.inject({ method: method as 'GET', url, headers: { host: '127.0.0.1:4994', authorization: `Bearer ${agent.config.token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, payload: body === undefined ? undefined : JSON.stringify(body) });
    let json: T;
    try {
      json = res.json() as T;
    } catch {
      json = undefined as T;
    }
    return { status: res.statusCode, json, res };
  };

  beforeAll(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-map-'));
    fs.mkdirSync(path.join(tmp, 'home'));
    agent = await buildAgent(loadConfig({ dataDir: path.join(tmp, 'data'), port: 4994, homeDir: path.join(tmp, 'home') }));
    for (const [name, description, body] of [
      ['Impeccable Design', 'Design e refinamento visual de interfaces frontend', '# UI\nUse junto com frontend-patterns.'],
      ['Frontend Patterns', 'Componentes e interfaces frontend responsivas', '# Padrões'],
    ]) {
      const prev = await call<{ stagingId: string }>('POST', '/api/import/preview', { type: 'manual', name, description, body });
      const saved = await call<Skill[]>('POST', '/api/import/commit', { stagingId: prev.json.stagingId, roots: [''], platformIds: [] });
      ids.push(saved.json[0]!.id);
    }
  });
  afterAll(async () => {
    await agent.app.close();
    agent.db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('carrega Skills reais com relações e atualiza quando a biblioteca muda', async () => {
    const m = await call<{ skills: { id: string }[]; relations: { kind: string }[] }>('GET', '/api/map');
    expect(m.json.skills.map((s) => s.id).sort()).toEqual([...ids].sort());
    expect(m.json.relations.some((r) => r.kind === 'confirmed')).toBe(true);
    const prev = await call<{ stagingId: string }>('POST', '/api/import/preview', { type: 'manual', name: 'Nova Skill', description: 'x', body: '# y' });
    await call('POST', '/api/import/commit', { stagingId: prev.json.stagingId, roots: [''], platformIds: [] });
    const m2 = await call<{ skills: unknown[] }>('GET', '/api/map');
    expect(m2.json.skills).toHaveLength(3);
  });

  it('prévia mostra compatibilidade, recomendações e avisos de licença', async () => {
    const r = await call<{ skills: { status: string }[]; recommendations: { skillId: string }[]; conflicts: string[]; estimatedBytes: number }>('POST', '/api/map/preview', { ids: [ids[0]], platformId: 'codex', format: 'zip' });
    expect(r.json.skills[0]!.status).toBe('compatible');
    expect(r.json.recommendations.map((x) => x.skillId)).toContain(ids[1]);
    expect(r.json.conflicts.some((c) => c.includes('licença'))).toBe(true);
    expect(r.json.estimatedBytes).toBeGreaterThan(0);
  });

  it('gera ZIP e Markdown sem alterar os originais', async () => {
    const before = (await call<Skill>('GET', `/api/skills/${ids[0]}`)).json.contentHash;
    const zip = await call('POST', '/api/map/export', { ids, platformId: 'gemini-cli', format: 'zip', name: 'Frontend' });
    expect(zip.status).toBe(200);
    expect(zip.res.headers['content-disposition']).toContain('cursor-frontend-gemini.zip');
    const entries = Object.keys(unzipSync(new Uint8Array(zip.res.rawPayload)));
    expect(entries).toEqual(expect.arrayContaining(['.gemini/skills/impeccable-design/SKILL.md', 'GEMINI.md', 'cursor-manifest.json']));
    const md = await call('POST', '/api/map/export', { ids, platformId: 'universal', format: 'md', name: 'Frontend' });
    expect(md.res.headers['content-type']).toContain('text/markdown');
    expect(md.res.body).toContain('## Skill: impeccable-design');
    expect((await call<Skill>('GET', `/api/skills/${ids[0]}`)).json.contentHash).toBe(before);
    expect((await call('POST', '/api/map/export', { ids: [], platformId: 'codex', format: 'md' })).status).toBe(400);
  });

  it('coleções: criar, editar, duplicar e excluir', async () => {
    const c = await call<{ id: string; skillIds: string[] }>('POST', '/api/collections', { name: 'Frontend Pack', description: 'UI', skillIds: ids, platformId: 'claude-code', format: 'zip' });
    expect(c.json.skillIds).toHaveLength(2);
    const e = await call<{ name: string; format: string }>('PUT', `/api/collections/${c.json.id}`, { name: 'Frontend Pack 2', skillIds: [ids[0]], platformId: 'codex', format: 'md' });
    expect(e.json.name).toBe('Frontend Pack 2');
    expect(e.json.format).toBe('md');
    const d = await call<{ name: string }>('POST', `/api/collections/${c.json.id}/duplicate`);
    expect(d.json.name).toBe('Frontend Pack 2 (cópia)');
    expect((await call('POST', '/api/collections', { name: 'Frontend Pack 2', skillIds: [] })).status).toBe(409);
    await call('DELETE', `/api/collections/${c.json.id}`);
    expect((await call<unknown[]>('GET', '/api/collections')).json).toHaveLength(1);
  });
});
