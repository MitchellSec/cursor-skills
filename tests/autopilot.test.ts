import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Skill } from '@cursor/shared';
import { loadConfig } from '../apps/agent/src/config.ts';
import { buildAgent, type Agent } from '../apps/agent/src/server.ts';

/* Ollama simulado: começa sem o modelo; /api/pull "baixa" e passa a listá-lo. */
let installed = false;
let pulls = 0;
const fake = http.createServer((req, res) => {
  const json = (v: unknown) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(v));
  };
  if (req.url === '/api/version') return json({ version: 'fake' });
  if (req.url === '/api/tags') return json({ models: installed ? [{ name: 'qwen2.5:3b' }] : [] });
  if (req.url === '/api/ps') return json({ models: [] });
  if (req.url === '/api/generate') return json({});
  if (req.url === '/api/pull') {
    pulls++;
    res.setHeader('Content-Type', 'application/x-ndjson');
    res.write(JSON.stringify({ status: 'pulling', total: 100, completed: 50 }) + '\n');
    res.write(JSON.stringify({ status: 'success', total: 100, completed: 100 }) + '\n');
    installed = true;
    return res.end();
  }
  if (req.url === '/api/chat') {
    return json({ message: { content: JSON.stringify({ summary: 'Resumo gerado pela IA', category: 'Banco de dados', subcategory: 'SQL', tags: ['sql', 'postgres'], purpose: 'x', confidence: 0.9 }) } });
  }
  res.statusCode = 404;
  res.end();
});

let tmp: string;
let agent: Agent;
let skill: Skill;

beforeAll(async () => {
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-autopilot-'));
  fs.mkdirSync(path.join(tmp, 'home'));
  agent = await buildAgent(loadConfig({ dataDir: path.join(tmp, 'data'), port: 4993, homeDir: path.join(tmp, 'home') }));
  // Começa só com regras (como quando o modelo ainda não existe).
  agent.intelligence.updateSettings({ enabled: false });
  const h = { host: '127.0.0.1:4993', authorization: `Bearer ${agent.config.token}`, 'content-type': 'application/json' };
  const prev = await agent.app.inject({ method: 'POST', url: '/api/import/preview', headers: h, payload: JSON.stringify({ type: 'manual', name: 'Esquemas SQL', description: 'Modelagem de tabelas e migrações PostgreSQL', body: '# SQL' }) });
  const saved = await agent.app.inject({ method: 'POST', url: '/api/import/commit', headers: h, payload: JSON.stringify({ stagingId: prev.json().stagingId, roots: [''], platformIds: [] }) });
  skill = saved.json()[0];
});

afterAll(async () => {
  agent.autopilot.stop();
  await agent.app.close();
  agent.db.close();
  fake.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('IA sob demanda (Organizar)', () => {
  it('importar não organiza sozinho', () => {
    expect(agent.library.get(skill.id).classifiedBy).toBeNull();
  });

  it('sem Ollama acessível, organiza com regras ao pedir', async () => {
    agent.intelligence.updateSettings({ enabled: true, autoManage: true, baseUrl: 'http://127.0.0.1:1' });
    await agent.autopilot.organize('pending');
    expect(agent.library.get(skill.id).classifiedBy).toBe('rules');
    expect(pulls).toBe(0);
  });

  it('ao organizar, baixa o modelo que falta e classifica com a IA', async () => {
    const port = (fake.address() as AddressInfo).port;
    agent.intelligence.updateSettings({ enabled: true, autoManage: true, baseUrl: `http://127.0.0.1:${port}` });
    await agent.autopilot.organize([skill.id], true);
    expect(pulls).toBe(1);
    expect(agent.autopilot.get().state).toBe('ready');
    const s = agent.library.get(skill.id);
    expect(s.classifiedBy).toBe('ai');
    expect(s.category).toBe('Banco de dados');
    expect(s.summary).toBe('Resumo gerado pela IA');
  });

  it('respeita classificação manual e não baixa de novo', async () => {
    agent.library.patch(skill.id, { category: 'Minha categoria' });
    await agent.autopilot.organize([skill.id]);
    expect(pulls).toBe(1);
    expect(agent.library.get(skill.id).category).toBe('Minha categoria');
  });

  it('sem preparo automático, não baixa nada', async () => {
    installed = false;
    agent.intelligence.updateSettings({ autoManage: false });
    expect(await agent.autopilot.prepare()).toBe(false);
    expect(pulls).toBe(1);
  });
});
