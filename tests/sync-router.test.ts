import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Skill } from '@cursor/shared';
import { loadConfig } from '../apps/agent/src/config.ts';
import { buildAgent, type Agent } from '../apps/agent/src/server.ts';

/* Dois agentes = dois computadores do mesmo usuário. A "nuvem" é simulada pelo que a interface faria. */
let tmp: string;
let a: Agent;
let b: Agent;

async function call<T = unknown>(agent: Agent, method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: T; raw: string; headers: Record<string, unknown> }> {
  const res = await agent.app.inject({
    method: method as 'GET',
    url,
    headers: { host: `127.0.0.1:${agent.config.port}`, authorization: `Bearer ${agent.config.token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    payload: body === undefined ? undefined : JSON.stringify(body),
  });
  let json: T;
  try {
    json = res.json() as T;
  } catch {
    json = undefined as T;
  }
  return { status: res.statusCode, json, raw: res.body, headers: res.headers };
}

async function make(name: string, port: number): Promise<Agent> {
  const home = path.join(tmp, name, 'home');
  fs.mkdirSync(home, { recursive: true });
  const agent = await buildAgent(loadConfig({ dataDir: path.join(tmp, name, 'data'), port, homeDir: home }));
  agent.intelligence.updateSettings({ enabled: false });
  return agent;
}

async function importManual(agent: Agent, name: string, description: string, body: string): Promise<Skill> {
  const prev = await call<{ stagingId: string }>(agent, 'POST', '/api/import/preview', { type: 'manual', name, description, body });
  const saved = await call<Skill[]>(agent, 'POST', '/api/import/commit', { stagingId: prev.json.stagingId, roots: [''], platformIds: ['claude-code'] });
  return saved.json[0]!;
}

/** O que a interface faz: lê o estado de A, baixa os blobs que B não tem e entrega a B. */
async function transfer(from: Agent, to: Agent) {
  const state = (await call<{ skills: (Skill & { versions: { files: { hash: string }[] }[] })[]; deletions: unknown[] }>(from, 'GET', '/api/sync/state')).json;
  const hashes = state.skills.flatMap((s) => s.versions.flatMap((v) => v.files.map((f) => f.hash)));
  const { missing } = (await call<{ missing: string[] }>(to, 'POST', '/api/sync/missing', { hashes })).json;
  const blobs: Record<string, string> = {};
  for (const h of missing) {
    const r = await from.app.inject({ method: 'GET', url: `/api/blobs/${h}`, headers: { host: `127.0.0.1:${from.config.port}`, authorization: `Bearer ${from.config.token}` } });
    blobs[h] = r.rawPayload.toString('base64');
  }
  return call<{ added: string[]; updated: string[]; removed: string[]; conflicts: string[] }>(to, 'POST', '/api/sync/merge', { skills: state.skills, deletions: state.deletions, blobs });
}

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-sync-'));
  a = await make('a', 4991);
  b = await make('b', 4992);
});

afterAll(async () => {
  for (const ag of [a, b]) {
    await ag.app.close();
    ag.db.close();
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('sincronização entre computadores', () => {
  let skill: Skill;

  it('recupera a biblioteca em outro computador, com versões e associações', async () => {
    skill = await importManual(a, 'API segura', 'Boas práticas de API REST com autenticação', '# API\nUse JWT.');
    await call(a, 'PUT', `/api/skills/${skill.id}/file`, { path: 'SKILL.md', content: '---\nname: api-segura\ndescription: Boas práticas de API REST com autenticação\n---\n# API v2\n' });
    const r = await transfer(a, b);
    expect(r.status).toBe(200);
    expect(r.json.added).toEqual(['api-segura']);
    const onB = (await call<Skill>(b, 'GET', `/api/skills/${skill.id}`)).json;
    expect(onB.currentVersion).toBe(2);
    expect(onB.platforms.map((p) => p.platformId)).toEqual(['claude-code']);
    const versions = (await call<{ versionNo: number }[]>(b, 'GET', `/api/skills/${skill.id}/versions`)).json;
    expect(versions.map((v) => v.versionNo)).toEqual([2, 1]);
    expect((await call(b, 'GET', `/api/skills/${skill.id}/file?path=SKILL.md`)).raw).toContain('API v2');
  });

  it('é idempotente', async () => {
    const r = await transfer(a, b);
    expect(r.json.added).toEqual([]);
    expect(r.json.updated).toEqual([]);
  });

  it('edições paralelas viram versões separadas, sem perda', async () => {
    await call(a, 'PUT', `/api/skills/${skill.id}/file`, { path: 'SKILL.md', content: '---\nname: api-segura\ndescription: x\n---\n# Edição em A\n' });
    await new Promise((r) => setTimeout(r, 15));
    await call(b, 'PUT', `/api/skills/${skill.id}/file`, { path: 'SKILL.md', content: '---\nname: api-segura\ndescription: y\n---\n# Edição em B\n' });
    const r = await transfer(a, b);
    expect(r.json.updated).toEqual(['api-segura']);
    const versions = (await call<{ versionNo: number; note: string }[]>(b, 'GET', `/api/skills/${skill.id}/versions`)).json;
    expect(versions).toHaveLength(4);
    expect(versions.some((v) => v.note.includes('outro computador'))).toBe(true);
    // B editou por último: o conteúdo atual em B continua o dele.
    expect((await call(b, 'GET', `/api/skills/${skill.id}/file?path=SKILL.md`)).raw).toContain('Edição em B');
  });

  it('rejeita blob adulterado', async () => {
    const r = await call(b, 'POST', '/api/sync/merge', { skills: [], deletions: [], blobs: { ['a'.repeat(64)]: Buffer.from('x').toString('base64') } });
    expect(r.status).toBe(400);
  });

  it('propaga exclusões', async () => {
    const other = await importManual(a, 'Temporaria', 'Skill temporária', '# tmp');
    await transfer(a, b);
    await call(a, 'DELETE', `/api/skills/${other.id}`);
    const r = await transfer(a, b);
    expect(r.json.removed).toEqual(['temporaria']);
    expect((await call(b, 'GET', `/api/skills/${other.id}`)).status).toBe(404);
  });
});

describe('Smart Skill Router', () => {
  let projectId: string;
  let projDir: string;
  let skill: Skill;

  it('planeja e aplica: instala no projeto, escreve o bloco e os hooks, preservando o que existia', async () => {
    skill = await importManual(a, 'Interface moderna', 'Design de interfaces frontend responsivas e acessíveis', '# UI');
    projDir = path.join(a.config.homeDir, 'estoque');
    fs.mkdirSync(path.join(projDir, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(projDir, 'CLAUDE.md'), '# Projeto estoque\n\nRegras do time.\n');
    fs.writeFileSync(path.join(projDir, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(npm test)'] } }));
    projectId = (await call<{ id: string }>(a, 'POST', '/api/projects', { path: projDir })).json.id;
    await call(a, 'PUT', `/api/projects/${projectId}/skills`, { skillIds: [skill.id] });

    const plan = await call<{ kind: string }[]>(a, 'POST', `/api/projects/${projectId}/router/plan`, { mode: 'automatic', platformIds: ['claude-code', 'codex'] });
    expect(plan.json.map((c) => c.kind)).toEqual(['install', 'instructions', 'hooks', 'install', 'instructions']);
    expect(fs.existsSync(path.join(projDir, 'AGENTS.md'))).toBe(false); // planejar não escreve nada

    const r = await call<{ errors: string[] }>(a, 'POST', `/api/projects/${projectId}/router/apply`, { mode: 'automatic', platformIds: ['claude-code', 'codex'] });
    expect(r.json.errors).toEqual([]);
    expect(fs.existsSync(path.join(projDir, '.claude', 'skills', 'interface-moderna', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(projDir, '.agents', 'skills', 'interface-moderna', 'SKILL.md'))).toBe(true);
    const claudeMd = fs.readFileSync(path.join(projDir, 'CLAUDE.md'), 'utf8');
    expect(claudeMd).toContain('Regras do time.');
    expect(claudeMd).toContain('**interface-moderna**');
    const settings = JSON.parse(fs.readFileSync(path.join(projDir, '.claude', 'settings.json'), 'utf8'));
    expect(settings.permissions.allow).toEqual(['Bash(npm test)']);
    expect(JSON.stringify(settings.hooks.UserPromptSubmit)).toContain('cursor-hook.mjs');
    expect(settings.hooks.PostToolUse[0].matcher).toBe('Skill');
  });

  it('reaplicar não duplica o bloco nem os hooks', async () => {
    await call(a, 'POST', `/api/projects/${projectId}/router/apply`, { mode: 'automatic', platformIds: ['claude-code'] });
    const claudeMd = fs.readFileSync(path.join(projDir, 'CLAUDE.md'), 'utf8');
    expect(claudeMd.match(/cursor:skills:start/g)).toHaveLength(1);
    const settings = JSON.parse(fs.readFileSync(path.join(projDir, '.claude', 'settings.json'), 'utf8'));
    expect(settings.hooks.UserPromptSubmit).toHaveLength(1);
  });

  it('hook recomenda Skills instaladas e registra o uso real', async () => {
    const ctx = await call<{ context: string }>(a, 'POST', '/api/router/hook', { event: 'prompt', platformId: 'claude-code', cwd: path.join(projDir, 'src'), prompt: 'Crie uma interface moderna e responsiva para o cadastro de produtos' });
    expect(ctx.json.context).toContain('interface-moderna');
    await call(a, 'POST', '/api/router/hook', { event: 'used', platformId: 'claude-code', cwd: projDir, skill: 'interface-moderna' });
    const events = (await call<{ kind: string; skillName: string }[]>(a, 'GET', `/api/projects/${projectId}/router/events`)).json;
    expect(events.map((e) => e.kind)).toEqual(['used', 'recommended']);
    // Fora de projetos cadastrados, nada é sugerido.
    const none = await call<{ context: string }>(a, 'POST', '/api/router/hook', { event: 'prompt', platformId: 'claude-code', cwd: a.config.homeDir, prompt: 'Crie uma interface moderna e responsiva' });
    expect(none.json.context).toBe('');
  });

  it('remover a integração limpa só o que é do Cursor', async () => {
    await call(a, 'POST', `/api/projects/${projectId}/router/detach`);
    const claudeMd = fs.readFileSync(path.join(projDir, 'CLAUDE.md'), 'utf8');
    expect(claudeMd).toContain('Regras do time.');
    expect(claudeMd).not.toContain('cursor:skills');
    expect(fs.existsSync(path.join(projDir, 'AGENTS.md'))).toBe(false);
    const settings = JSON.parse(fs.readFileSync(path.join(projDir, '.claude', 'settings.json'), 'utf8'));
    expect(settings).toEqual({ permissions: { allow: ['Bash(npm test)'] } });
  });

  it('perfis reutilizáveis', async () => {
    const prof = await call<{ id: string }>(a, 'POST', '/api/profiles', { name: 'Frontend', description: 'UI', skillIds: [skill.id] });
    await call(a, 'PUT', `/api/projects/${projectId}/skills`, { skillIds: [] });
    const r = await call<{ skillIds: string[] }>(a, 'POST', `/api/projects/${projectId}/apply-profile`, { profileId: prof.json.id });
    expect(r.json.skillIds).toEqual([skill.id]);
  });
});

describe('interface publicada', () => {
  it('responde ao preflight de Local Network Access do Chrome', async () => {
    const r = await a.app.inject({
      method: 'OPTIONS',
      url: '/api/status',
      headers: { host: '127.0.0.1:4991', origin: 'https://cursor-skills-tau.vercel.app', 'access-control-request-method': 'GET', 'access-control-request-private-network': 'true' },
    });
    expect(r.statusCode).toBe(204);
    expect(r.headers['access-control-allow-private-network']).toBe('true');
    expect(r.headers['access-control-allow-origin']).toBe('https://cursor-skills-tau.vercel.app');
  });
});
