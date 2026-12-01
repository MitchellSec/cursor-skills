import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { Skill } from '@cursor/shared';
import { loadConfig } from '../apps/agent/src/config.ts';
import { buildAgent, type Agent } from '../apps/agent/src/server.ts';

let agent: Agent;
let tmp: string;
let home: string;
const PORT = 4999;
const host = `127.0.0.1:${PORT}`;
let auth: Record<string, string>;

async function api<T = unknown>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: T; raw: string }> {
  const res = await agent.app.inject({
    method: method as 'GET',
    url,
    headers: { host, ...auth, ...(body !== undefined && !Buffer.isBuffer(body) ? { 'content-type': 'application/json' } : {}), ...headers },
    payload: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
  });
  let json: T;
  try {
    json = res.json() as T;
  } catch {
    json = undefined as T;
  }
  return { status: res.statusCode, json, raw: res.body };
}

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-test-'));
  home = path.join(tmp, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'skills'), { recursive: true });
  const config = loadConfig({ dataDir: path.join(tmp, 'data'), port: PORT, homeDir: home });
  agent = await buildAgent(config);
  // Mantém os testes sem rede: IA desligada (classificador por regras).
  agent.intelligence.updateSettings({ enabled: false });
  auth = { authorization: `Bearer ${config.token}` };
});

afterAll(async () => {
  await agent.app.close();
  agent.db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('segurança do agente', () => {
  it('exige autenticação', async () => {
    const r = await agent.app.inject({ method: 'GET', url: '/api/skills', headers: { host } });
    expect(r.statusCode).toBe(401);
  });

  it('bloqueia hosts externos (DNS rebinding)', async () => {
    const r = await agent.app.inject({ method: 'GET', url: '/api/health', headers: { host: 'evil.example:4999' } });
    expect(r.statusCode).toBe(421);
  });

  it('bloqueia origens não autorizadas mesmo com token', async () => {
    const r = await api('GET', '/api/skills', undefined, { origin: 'https://evil.example' });
    expect(r.status).toBe(403);
  });

  it('cookie de sessão não autoriza POST entre origens (CSRF)', async () => {
    const { createHmac } = await import('node:crypto');
    const session = createHmac('sha256', agent.config.token).update('cursor-web-session').digest('hex');
    const r = await agent.app.inject({ method: 'POST', url: '/api/ai/analyze', headers: { host, cookie: `cursor_session=${session}`, 'content-type': 'application/json' }, payload: '{"target":"pending"}' });
    expect(r.statusCode).toBe(403);
    const ok = await agent.app.inject({ method: 'GET', url: '/api/skills', headers: { host, cookie: `cursor_session=${session}` } });
    expect(ok.statusCode).toBe(200);
  });

  it('impede importar pastas fora dos diretórios autorizados', async () => {
    const r = await api('POST', '/api/import/preview', { type: 'folder', path: path.parse(tmp).root });
    expect(r.status).toBe(403);
  });

  it('rejeita ZIP com Zip Slip', async () => {
    const zip = Buffer.from(zipSync({ '../../evil.txt': strToU8('x') }));
    const r = await api('POST', '/api/import/upload?kind=zip&filename=x.zip', zip, { 'content-type': 'application/octet-stream' });
    expect(r.status).toBe(400);
  });
});

describe('fluxo completo: importar, salvar, instalar, versionar, remover', () => {
  let skill: Skill;
  const skillDir = () => path.join(home, 'projetos', 'impeccable');

  it('importa uma pasta local com SKILL.md e mostra compatibilidade', async () => {
    fs.mkdirSync(path.join(skillDir(), 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(skillDir(), 'SKILL.md'), '---\nname: impeccable\ndescription: Design, critique and polish frontend interfaces with typography and accessibility.\nlicense: Apache-2.0\n---\n\n# Impeccable\n');
    fs.writeFileSync(path.join(skillDir(), 'scripts', 'check.sh'), 'echo ok');
    const prev = await api<{ stagingId: string; candidates: { root: string; name: string; compat: Record<string, { status: string }>; riskLevel: string }[] }>('POST', '/api/import/preview', { type: 'folder', path: skillDir() });
    expect(prev.status).toBe(200);
    expect(prev.json.candidates).toHaveLength(1);
    expect(prev.json.candidates[0]!.compat['claude-code']!.status).toBe('compatible');

    const commit = await api<Skill[]>('POST', '/api/import/commit', { stagingId: prev.json.stagingId, roots: [''], platformIds: ['claude-code', 'codex'] });
    expect(commit.status).toBe(200);
    skill = commit.json[0]!;
    expect(skill.files.map((f) => f.path).sort()).toEqual(['SKILL.md', 'scripts/check.sh']);
    expect(skill.platforms.map((p) => p.platformId).sort()).toEqual(['claude-code', 'codex']);
    // Mesmo formato: nenhuma cópia adaptada necessária.
    expect(skill.platforms.every((p) => p.adaptedManifest === null)).toBe(true);
    expect(skill.installations).toHaveLength(0); // salvar não instala
  });

  it('não organiza sozinho; organiza quando o usuário pede', async () => {
    await new Promise((r) => setTimeout(r, 200));
    expect((await api<Skill>('GET', `/api/skills/${skill.id}`)).json.classifiedBy).toBeNull();
    const r = await api('POST', '/api/ai/analyze', { target: 'pending' });
    expect(r.status).toBe(200);
    for (let i = 0; i < 50; i++) {
      const s = await api<Skill>('GET', `/api/skills/${skill.id}`);
      if (s.json.category) {
        expect(s.json.category).toBe('Design');
        expect(s.json.classifiedBy).toBe('rules');
        return;
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    throw new Error('classificação não ocorreu');
  });

  it('instala no Claude Code e remove sem afetar outras Skills', async () => {
    const other = path.join(home, '.claude', 'skills', 'outra-skill');
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, 'SKILL.md'), '---\nname: outra-skill\ndescription: x\n---\n');

    const r = await api<Skill>('POST', `/api/skills/${skill.id}/install`, { platformId: 'claude-code' });
    expect(r.status).toBe(200);
    const target = path.join(home, '.claude', 'skills', 'impeccable');
    expect(fs.existsSync(path.join(target, 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(target, 'scripts', 'check.sh'))).toBe(true);

    const scan = await api<{ slug: string; managed: boolean }[]>('GET', '/api/platforms/claude-code/installed');
    expect(scan.json.find((s) => s.slug === 'impeccable')?.managed).toBe(true);
    expect(scan.json.find((s) => s.slug === 'outra-skill')?.managed).toBe(false);

    const inst = r.json.installations[0]!;
    const u = await api<Skill>('DELETE', `/api/skills/${skill.id}/installations/${inst.id}`);
    expect(u.status).toBe(200);
    expect(fs.existsSync(target)).toBe(false);
    expect(fs.existsSync(path.join(other, 'SKILL.md'))).toBe(true);
  });

  it('não sobrescreve pasta alheia sem confirmação', async () => {
    const foreign = path.join(home, '.claude', 'skills', 'impeccable');
    fs.mkdirSync(foreign, { recursive: true });
    fs.writeFileSync(path.join(foreign, 'SKILL.md'), 'meu conteúdo');
    const r = await api<{ code: string }>('POST', `/api/skills/${skill.id}/install`, { platformId: 'claude-code' });
    expect(r.status).toBe(409);
    expect(r.json.code).toBe('OVERWRITE_REQUIRED');
    const ok = await api<Skill>('POST', `/api/skills/${skill.id}/install`, { platformId: 'claude-code', confirmOverwrite: true });
    expect(ok.status).toBe(200);
    const backups = fs.readdirSync(path.join(agent.config.dataDir, 'backups'));
    expect(backups.some((b) => b.includes('claude-code-impeccable'))).toBe(true);
  });

  it('edita, cria versão e restaura a anterior', async () => {
    const w = await api<Skill>('PUT', `/api/skills/${skill.id}/file`, { path: 'SKILL.md', content: '---\nname: impeccable\ndescription: Nova descrição\n---\n# v2\n' });
    expect(w.json.currentVersion).toBe(2);
    expect(w.json.description).toBe('Nova descrição');
    const v = await api<{ versionNo: number }[]>('GET', `/api/skills/${skill.id}/versions`);
    expect(v.json.map((x) => x.versionNo)).toEqual([2, 1]);
    const r = await api<Skill>('POST', `/api/skills/${skill.id}/restore`, { versionNo: 1 });
    expect(r.json.currentVersion).toBe(3);
    const file = await api('GET', `/api/skills/${skill.id}/file?path=SKILL.md`);
    expect(file.raw).toContain('# Impeccable');
    // A instalação ficou desatualizada em relação à versão atual.
    const scan = await api<{ slug: string; outdated: boolean }[]>('GET', '/api/platforms/claude-code/installed');
    expect(scan.json.find((s) => s.slug === 'impeccable')?.outdated).toBe(false);
  });

  it('rejeita escrita fora da Skill', async () => {
    const r = await api('PUT', `/api/skills/${skill.id}/file`, { path: '../../fora.txt', content: 'x' });
    expect(r.status).toBe(400);
  });

  it('associa a um projeto e recomenda para uma tarefa', async () => {
    const projDir = path.join(home, 'projetos', 'estoque');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'package.json'), JSON.stringify({ dependencies: { react: '19', tailwindcss: '4' } }));
    fs.writeFileSync(path.join(projDir, 'CLAUDE.md'), '#');
    const p = await api<{ id: string; frameworks: string[]; platforms: string[] }>('POST', '/api/projects', { path: projDir });
    expect(p.json.frameworks).toEqual(expect.arrayContaining(['React', 'Tailwind CSS']));
    expect(p.json.platforms).toContain('claude-code');
    const s = await api<{ skillIds: string[] }>('PUT', `/api/projects/${p.json.id}/skills`, { skillIds: [skill.id] });
    expect(s.json.skillIds).toEqual([skill.id]);
    const rec = await api<{ skillId: string; reasons: string[] }[]>('POST', '/api/ai/recommend', { task: 'Crie uma interface moderna para um sistema de estoque', projectId: p.json.id });
    expect(rec.json[0]?.skillId).toBe(skill.id);
    expect(rec.json[0]?.reasons).toContain('Associada ao projeto');
  });

  it('exporta ZIP e impede excluir Skill instalada', async () => {
    const z = await agent.app.inject({ method: 'POST', url: '/api/skills/export', headers: { host, ...auth, 'content-type': 'application/json' }, payload: JSON.stringify({ ids: [skill.id] }) });
    expect(z.statusCode).toBe(200);
    expect(z.headers['content-type']).toContain('application/zip');
    const del = await api('DELETE', `/api/skills/${skill.id}`);
    expect(del.status).toBe(409);
  });

  it('reconhece a mesma Skill com quebras de linha do Windows (CRLF)', async () => {
    // Simula uma cópia instalada por outra ferramenta via checkout Git no Windows.
    const dir = path.join(home, '.agents', 'skills', 'impeccable');
    fs.mkdirSync(dir, { recursive: true });
    const current = (await api('GET', `/api/skills/${skill.id}/file?path=SKILL.md`)).raw;
    fs.writeFileSync(path.join(dir, 'SKILL.md'), current.replace(/\n/g, '\r\n'));
    fs.mkdirSync(path.join(dir, 'scripts'));
    fs.writeFileSync(path.join(dir, 'scripts', 'check.sh'), 'echo ok');
    const scan = await api<{ slug: string; managed: boolean; inLibrary: string | null }[]>('GET', '/api/platforms/codex/installed');
    const found = scan.json.find((s) => s.slug === 'impeccable');
    expect(found?.managed).toBe(false);
    expect(found?.inLibrary).toBe(skill.id);
    // Conteúdo equivalente: instala sem pedir confirmação de sobrescrita (com backup).
    const r = await api<Skill>('POST', `/api/skills/${skill.id}/install`, { platformId: 'codex' });
    expect(r.status).toBe(200);
  });

  it('importa SKILL.md avulso e detecta duplicata por nome', async () => {
    const prev = await api<{ candidates: { duplicateOf: { kind: string } | null }[] }>('POST', '/api/import/upload?kind=skill-md&filename=SKILL.md', Buffer.from('---\nname: impeccable\ndescription: outra versão\n---\n'), { 'content-type': 'application/octet-stream' });
    expect(prev.status).toBe(200);
    expect(prev.json.candidates[0]!.duplicateOf?.kind).toBe('same-name');
  });
});
