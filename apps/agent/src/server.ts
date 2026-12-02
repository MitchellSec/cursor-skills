import { createHmac, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { z, ZodError } from 'zod';
import {
  AiSettingsPatch,
  FileWriteRequest,
  ImportRequest,
  InstallRequest,
  ProjectCreate,
  ProjectSkillsUpdate,
  SaveToPlatformsRequest,
  SkillPatch,
  slugify,
  type AgentStatus,
  type DashboardSummary,
} from '@cursor/shared';
import { LimitError, UnsafePathError } from '@cursor/skill-engine';
import type { AgentConfig } from './config.ts';
import { openDb, type Db } from './db.ts';
import { HttpError } from './errors.ts';
import { Intelligence } from './intelligence.ts';
import { Library } from './library.ts';
import { PlatformRegistry } from './platforms.ts';
import { Projects } from './projects.ts';
import { Router } from './router.ts';
import { Autopilot } from './autopilot.ts';
import { SkillMap } from './skillmap.ts';
import { MergeRequest, Sync } from './sync.ts';

export const AGENT_VERSION = '0.1.0';

/** Referências iniciais verificadas em 2026-11-30 nos repositórios oficiais. */
export const EXPLORE_REFERENCES = [
  {
    name: 'Impeccable',
    description: 'Design, crítica, auditoria e refinamento de interfaces frontend.',
    author: 'Paul Bakaus',
    repository: 'https://github.com/pbakaus/impeccable',
    importUrl: 'https://github.com/pbakaus/impeccable/tree/HEAD/.claude/skills/impeccable',
    license: 'Apache-2.0',
  },
  {
    name: 'Frontend Design',
    description: 'Direção visual intencional para interfaces, evitando padrões genéricos.',
    author: 'Anthropic',
    repository: 'https://github.com/anthropics/skills',
    importUrl: 'https://github.com/anthropics/skills/tree/main/skills/frontend-design',
    license: 'Ver LICENSE.txt na pasta da Skill',
  },
];
const SESSION_COOKIE = 'cursor_session';

export interface Agent {
  app: FastifyInstance;
  db: Db;
  library: Library;
  intelligence: Intelligence;
  projects: Projects;
  router: Router;
  autopilot: Autopilot;
  skillMap: SkillMap;
  sync: Sync;
  config: AgentConfig;
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export async function buildAgent(config: AgentConfig, opts: { logger?: boolean } = {}): Promise<Agent> {
  const db = openDb(config.dataDir);
  const platforms = new PlatformRegistry(db, config.homeDir);
  const library = new Library(db, config, platforms);
  const intelligence = new Intelligence(db, library);
  const projects = new Projects(db, library);
  const sync = new Sync(db, library);
  const autopilot = new Autopilot(db, library, intelligence);
  const skillMap = new SkillMap(db, library);
  const router = new Router(db, library, projects, intelligence, path.resolve(import.meta.dirname, '../../../scripts/cursor-hook.mjs'));
  const sessionValue = createHmac('sha256', config.token).update('cursor-web-session').digest('hex');
  const selfOrigins = new Set([`http://127.0.0.1:${config.port}`, `http://localhost:${config.port}`]);
  const allowedHosts = new Set([`127.0.0.1:${config.port}`, `localhost:${config.port}`, `[::1]:${config.port}`]);
  const startedAt = Date.now();

  const app = Fastify({
    bodyLimit: 2 * 1024 * 1024,
    logger: opts.logger
      ? { level: 'info', redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-cursor-token"]'] }
      : false,
  });

  /* ----------------------------- Segurança ----------------------------- */

  app.addHook('onRequest', async (req, reply) => {
    // Proteção contra DNS rebinding: o agente só responde a hosts locais.
    const host = (req.headers.host ?? '').toLowerCase();
    if (!allowedHosts.has(host)) return reply.code(421).send({ error: 'Host não permitido' });

    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');

    if (!req.url.startsWith('/api/')) return;

    const origin = req.headers.origin;
    if (origin) {
      if (!config.allowedOrigins.has(origin)) return reply.code(403).send({ error: 'Origem não autorizada' });
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin');
      reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      reply.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE');
      reply.header('Access-Control-Max-Age', '600');
      // Chrome (Private/Local Network Access): páginas publicadas precisam de permissão explícita para falar com 127.0.0.1.
      if (req.headers['access-control-request-private-network']) reply.header('Access-Control-Allow-Private-Network', 'true');
      reply.header('Access-Control-Expose-Headers', 'Content-Disposition, X-Cursor-Omitted');
    }
    if (req.method === 'OPTIONS') return reply.code(204).send();
    if (req.url === '/api/health') return;
    // Pareamento automático do site publicado: o navegador garante o cabeçalho Origin, então só a
    // interface oficial (lista allowedOrigins) consegue ler o token. Processos locais já podem ler o arquivo.
    if (req.url === '/api/pair' && req.method === 'GET') {
      if (!origin || selfOrigins.has(origin)) return reply.code(403).send({ error: 'Pareamento só pelo site publicado' });
      return reply.header('Cache-Control', 'no-store').send({ token: config.token });
    }

    const auth = req.headers.authorization;
    const bearerOk = typeof auth === 'string' && auth.startsWith('Bearer ') && safeEqual(auth.slice(7), config.token);
    const cookie = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    const cookieOk = typeof cookie === 'string' && safeEqual(cookie, sessionValue);
    if (!bearerOk && !cookieOk) return reply.code(401).send({ error: 'Agente local: autenticação necessária' });
    // CSRF: com cookie, operações que alteram estado exigem a própria origem do agente.
    if (!bearerOk && req.method !== 'GET' && req.method !== 'HEAD') {
      if (!origin || !selfOrigins.has(origin)) return reply.code(403).send({ error: 'Requisição entre origens bloqueada' });
    }
  });

  app.setErrorHandler((err: Error & { statusCode?: number; extra?: Record<string, unknown> }, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: 'Dados inválidos', details: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
    }
    if (err instanceof UnsafePathError) return reply.code(400).send({ error: err.message });
    if (err instanceof LimitError) return reply.code(413).send({ error: err.message });
    if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message, ...err.extra });
    const code = err.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 500;
    if (code === 500) app.log.error({ err: err.message }, 'erro interno');
    // Mensagens de erro de rede/IO são úteis ao usuário, mas sem stack.
    return reply.code(code).send({ error: code === 500 ? `Falha na operação: ${err.message}` : err.message });
  });

  app.addContentTypeParser(['application/octet-stream', 'application/zip'], { parseAs: 'buffer', bodyLimit: 50 * 1024 * 1024 }, (_req, body, done) => done(null, body));

  const idParam = z.object({ id: z.string().uuid() });
  const p = <T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> => schema.parse(value);

  /* ------------------------------ Status ------------------------------- */

  app.get('/api/health', async () => ({ ok: true, app: 'cursor-agent', version: AGENT_VERSION }));

  app.get('/api/status', async (): Promise<AgentStatus> => {
    const ai = await intelligence.status();
    return {
      version: AGENT_VERSION,
      deviceId: config.deviceId,
      dataDir: config.dataDir,
      platform: process.platform,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      ai: { enabled: ai.enabled, reachable: ai.reachable, model: ai.model, modelInstalled: ai.modelInstalled, loaded: ai.loaded.some((m) => m.startsWith(ai.model)) },
      cloud: { configured: false },
    };
  });

  app.get('/api/dashboard', async (): Promise<DashboardSummary> => {
    const skills = library.list();
    const info = await platforms.info();
    const used = new Set(skills.flatMap((s) => s.platforms.map((x) => x.platformId)));
    return {
      totalSkills: skills.length,
      installedSkills: skills.filter((s) => s.installations.length > 0).length,
      configuredPlatforms: info.filter((i) => used.has(i.id)).length,
      detectedPlatforms: info.filter((i) => i.detected).length,
      pendingAnalysis: library.pendingAnalysis().length,
      favorites: skills.filter((s) => s.favorite).length,
      riskySkills: skills.filter((s) => s.riskLevel === 'high' || s.riskLevel === 'medium').length,
      recent: [...skills].sort((a, b) => b.importedAt.localeCompare(a.importedAt)).slice(0, 5).map((s) => ({ id: s.id, name: s.name, category: s.category, importedAt: s.importedAt, sourceType: s.sourceType })),
      activity: library.activity(12),
    };
  });

  app.get('/api/activity', async () => library.activity(100));

  /* ------------------------------ Skills ------------------------------- */

  app.get('/api/skills', async () => library.list());
  app.get('/api/skills/:id', async (req) => library.get(p(idParam, req.params).id));
  app.patch('/api/skills/:id', async (req) => library.patch(p(idParam, req.params).id, p(SkillPatch, req.body)));
  app.delete('/api/skills/:id', async (req, reply) => {
    await library.remove(p(idParam, req.params).id);
    return reply.code(204).send();
  });

  app.get('/api/skills/:id/file', async (req, reply) => {
    const { id } = p(idParam, req.params);
    const q = p(z.object({ path: z.string().min(1).max(400), version: z.coerce.number().int().positive().optional() }), req.query);
    const buf = library.readFile(id, q.path, q.version);
    // Sempre texto puro: o conteúdo é não confiável e nunca é servido como HTML.
    return reply.type('text/plain; charset=utf-8').header('Content-Security-Policy', "default-src 'none'").send(buf);
  });
  app.put('/api/skills/:id/file', async (req) => {
    const body = p(FileWriteRequest, req.body);
    return library.writeFile(p(idParam, req.params).id, body.path, body.content, body.note);
  });
  app.delete('/api/skills/:id/file', async (req) => library.deleteFile(p(idParam, req.params).id, p(z.object({ path: z.string().min(1).max(400) }), req.query).path));

  app.get('/api/skills/:id/versions', async (req) => library.versions(p(idParam, req.params).id));
  app.post('/api/skills/:id/restore', async (req) => library.restore(p(idParam, req.params).id, p(z.object({ versionNo: z.number().int().positive() }), req.body).versionNo));
  app.post('/api/skills/:id/duplicate', async (req) => library.duplicate(p(idParam, req.params).id));

  app.get('/api/skills/:id/compat', async (req) => library.compat(p(idParam, req.params).id));
  app.post('/api/skills/:id/platforms', async (req) => library.saveToPlatforms(p(idParam, req.params).id, p(SaveToPlatformsRequest, req.body).platformIds));
  app.delete('/api/skills/:id/platforms/:pid', async (req) => {
    const { id, pid } = p(z.object({ id: z.string().uuid(), pid: z.string().max(60) }), req.params);
    return library.removeFromPlatform(id, pid);
  });

  app.post('/api/skills/:id/install', async (req) => {
    const body = p(InstallRequest, req.body);
    return library.install(p(idParam, req.params).id, body.platformId, body.scope, body.projectId ?? null, body.confirmOverwrite);
  });
  app.delete('/api/skills/:id/installations/:iid', async (req) => {
    const { id, iid } = p(z.object({ id: z.string().uuid(), iid: z.string().uuid() }), req.params);
    return library.uninstall(id, iid);
  });

  app.post('/api/skills/:id/check-update', async (req) => library.checkUpdate(p(idParam, req.params).id));
  app.post('/api/skills/:id/update', async (req) => {
    return library.applyUpdate(p(idParam, req.params).id);
  });

  const sendZip = (reply: FastifyReply, name: string, buf: Buffer) =>
    reply.type('application/zip').header('Content-Disposition', `attachment; filename="${name.replace(/[^\w.-]/g, '_')}"`).send(buf);

  app.post('/api/skills/export', async (req, reply) => {
    const body = p(z.object({ ids: z.array(z.string().uuid()).min(1).max(500), variant: z.string().max(60).default('original') }), req.body);
    const name = body.ids.length === 1 ? `${library.get(body.ids[0]!).slug}.zip` : `cursor-skills-${body.ids.length}.zip`;
    return sendZip(reply, name, library.exportZip(body.ids, body.variant));
  });
  app.get('/api/export/all', async (_req, reply) => sendZip(reply, `cursor-biblioteca-${new Date().toISOString().slice(0, 10)}.zip`, library.exportAll()));

  /* ----------------------------- Importação ---------------------------- */

  app.post('/api/import/preview', async (req) => library.stage(await library.fetchSource(p(ImportRequest, req.body))));
  app.post('/api/import/upload', async (req: FastifyRequest) => {
    const q = p(z.object({ kind: z.enum(['zip', 'skill-md']), filename: z.string().max(200).default('skill') }), req.query);
    if (!Buffer.isBuffer(req.body)) throw new HttpError(415, 'Envie o arquivo como application/octet-stream');
    const r = library.uploadToFiles(q.kind, q.filename, req.body);
    return library.stage({ ...r, sourceUrl: q.filename, repository: null });
  });
  app.post('/api/import/commit', async (req) => {
    const body = p(z.object({ stagingId: z.string().max(80), roots: z.array(z.string().max(400)).min(1).max(200), platformIds: z.array(z.string().max(60)).max(20).default([]) }), req.body);
    // Sem organização automática: a IA só roda quando o usuário pede (Organizar).
    return library.commit(body.stagingId, body.roots, body.platformIds);
  });

  /* ---------------------------- Plataformas ---------------------------- */

  app.get('/api/platforms', async () => platforms.info());
  app.post('/api/platforms/refresh', async () => platforms.info(true));
  app.post('/api/platforms/custom', async (req) => {
    const body = p(z.object({ name: z.string().trim().min(2).max(40), userSkillsDir: z.string().min(3).max(500), projectSkillsDir: z.string().max(100).nullable().default(null) }), req.body);
    const dir = library.assertAuthorizedPath(body.userSkillsDir);
    const id = slugify(body.name);
    if (!id || platforms.all().some((a) => a.id === id)) throw new HttpError(409, 'Já existe uma plataforma com esse nome');
    if (body.projectSkillsDir && (path.isAbsolute(body.projectSkillsDir) || body.projectSkillsDir.includes('..'))) throw new HttpError(400, 'Diretório por projeto deve ser relativo');
    db.prepare('INSERT INTO custom_platforms (id, name, user_dir, project_dir) VALUES (?, ?, ?, ?)').run(id, body.name, dir, body.projectSkillsDir);
    library.log('platform', `Plataforma ${body.name} adicionada`);
    return platforms.info(true);
  });
  app.delete('/api/platforms/custom/:pid', async (req) => {
    const { pid } = p(z.object({ pid: z.string().max(60) }), req.params);
    const used = db.prepare('SELECT COUNT(*) AS n FROM installations WHERE platform_id = ?').get(pid) as { n: number };
    if (used.n) throw new HttpError(409, 'Desinstale as Skills desta plataforma antes de removê-la');
    db.prepare('DELETE FROM skill_platforms WHERE platform_id = ?').run(pid);
    db.prepare('DELETE FROM custom_platforms WHERE id = ?').run(pid);
    return platforms.info(true);
  });
  app.get('/api/platforms/:pid/installed', async (req) => library.scanInstalled(p(z.object({ pid: z.string().max(60) }), req.params).pid));
  app.post('/api/platforms/:pid/import-installed', async (req) => {
    const { pid } = p(z.object({ pid: z.string().max(60) }), req.params);
    const { slug } = p(z.object({ slug: z.string().min(1).max(100) }), req.body);
    const found = library.scanInstalled(pid).find((s) => s.slug === slug);
    if (!found) throw new HttpError(404, 'Skill instalada não encontrada');
    const r = await library.fetchSource({ type: 'folder', path: found.path });
    return library.stage({ ...r, sourceType: 'detected' });
  });

  /* ------------------------ Cursor Intelligence ------------------------ */

  app.get('/api/ai/status', async (req) => {
    const force = (req.query as Record<string, string>).force === '1';
    const st = await intelligence.status(force);
    return { ...st, settings: intelligence.settings(), pending: library.pendingAnalysis().length, jobs: intelligence.listJobs().slice(0, 10), autopilot: autopilot.get() };
  });
  app.get('/api/ai/settings', async () => intelligence.settings());
  app.patch('/api/ai/settings', async (req) => intelligence.updateSettings(p(AiSettingsPatch, req.body)));
  app.post('/api/ai/analyze', async (req) => {
    const body = p(z.object({ target: z.union([z.literal('pending'), z.literal('all'), z.array(z.string().uuid()).min(1).max(500)]), forceApply: z.boolean().optional() }), req.body);
    // Prepara o Ollama (inicia e baixa o modelo, se preciso) e organiza. Roda em segundo plano.
    void autopilot.organize(body.target, body.forceApply ?? false);
    return autopilot.get();
  });
  app.get('/api/ai/jobs', async () => intelligence.listJobs());
  app.post('/api/ai/jobs/:jid/cancel', async (req) => ({ cancelled: intelligence.cancel(p(z.object({ jid: z.string().uuid() }), req.params).jid) }));
  app.post('/api/ai/unload', async () => {
    await intelligence.unload();
    return { ok: true };
  });
  app.get('/api/ai/history', async () => intelligence.history());
  app.post('/api/ai/history/:hid/apply', async (req) => intelligence.applyHistory(p(z.object({ hid: z.coerce.number().int().positive() }), req.params).hid));
  app.get('/api/ai/duplicates', async () => intelligence.duplicates());
  app.post('/api/ai/recommend', async (req) => {
    const body = p(z.object({ task: z.string().trim().min(3).max(2000), platformId: z.string().max(60).optional(), projectId: z.string().uuid().optional() }), req.body);
    return intelligence.recommend(body.task, body);
  });

  /* ------------------------------ Skill Map ----------------------------- */

  const PlatformTarget = z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/);
  const ExportInput = z.object({
    ids: z.array(z.string().uuid()).min(1).max(1000),
    platformId: PlatformTarget,
    format: z.enum(['md', 'zip']),
    name: z.string().trim().max(80).default(''),
    description: z.string().trim().max(500).default(''),
    includeReferences: z.boolean().default(true),
  });
  app.get('/api/map', async () => skillMap.data());
  app.post('/api/map/preview', async (req) => {
    const b = p(ExportInput.extend({ ids: z.array(z.string().uuid()).max(1000) }), req.body);
    return skillMap.preview(b.ids, b.platformId, b.format, b.includeReferences);
  });
  app.post('/api/map/export', async (req, reply) => {
    const r = skillMap.export(p(ExportInput, req.body));
    return reply
      .type(r.mime)
      .header('Content-Disposition', `attachment; filename="${r.filename.replace(/[^\w.-]/g, '_')}"`)
      .header('X-Cursor-Omitted', String(r.omitted.length))
      .send(Buffer.from(r.data));
  });

  const CollectionInput = z.object({
    name: z.string().trim().min(1).max(60),
    description: z.string().trim().max(300).default(''),
    skillIds: z.array(z.string().uuid()).max(1000),
    platformId: PlatformTarget.default('claude-code'),
    format: z.enum(['md', 'zip']).default('zip'),
    includeReferences: z.boolean().default(true),
  });
  app.get('/api/collections', async () => skillMap.collections());
  app.post('/api/collections', async (req) => skillMap.saveCollection(p(CollectionInput, req.body)));
  app.put('/api/collections/:id', async (req) => skillMap.saveCollection({ ...p(CollectionInput, req.body), id: p(idParam, req.params).id }));
  app.post('/api/collections/:id/duplicate', async (req) => skillMap.duplicateCollection(p(idParam, req.params).id));
  app.delete('/api/collections/:id', async (req, reply) => {
    skillMap.deleteCollection(p(idParam, req.params).id);
    return reply.code(204).send();
  });

  /* ------------------------------ Explorar ----------------------------- */

  app.get('/api/explore/references', async () => EXPLORE_REFERENCES);
  app.get('/api/explore/search', async (req) => {
    const { q } = p(z.object({ q: z.string().trim().min(2).max(100) }), req.query);
    // Busca pública de repositórios (sem token). Limite do GitHub: 10 buscas/minuto por IP.
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(`${q} SKILL.md in:readme,description,name`)}&sort=stars&per_page=20`;
    const res = await fetch(url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'cursor-skill-manager' }, signal: AbortSignal.timeout(15_000) });
    if (res.status === 403 || res.status === 429) throw new HttpError(429, 'Limite de buscas do GitHub atingido. Aguarde um minuto.');
    if (!res.ok) throw new HttpError(502, `GitHub respondeu HTTP ${res.status}`);
    const data = (await res.json()) as { items?: { full_name: string; html_url: string; description: string | null; stargazers_count: number; license: { spdx_id: string } | null; pushed_at: string; owner: { login: string } }[] };
    return (data.items ?? []).map((r) => ({ fullName: r.full_name, url: r.html_url, description: r.description, stars: r.stargazers_count, license: r.license?.spdx_id ?? null, pushedAt: r.pushed_at, owner: r.owner.login }));
  });
  app.get('/api/import/staging/:sid/file', async (req, reply) => {
    const { sid } = p(z.object({ sid: z.string().uuid() }), req.params);
    const q = p(z.object({ root: z.string().max(400).default(''), path: z.string().min(1).max(400) }), req.query);
    return reply.type('text/plain; charset=utf-8').header('Content-Security-Policy', "default-src 'none'").send(library.stagedFile(sid, q.root, q.path));
  });

  /* ------------------------------ Projetos ----------------------------- */

  app.get('/api/projects', async () => projects.list());
  app.post('/api/projects', async (req) => projects.create(p(ProjectCreate, req.body).path));
  app.get('/api/projects/:id', async (req) => projects.get(p(idParam, req.params).id));
  app.post('/api/projects/:id/refresh', async (req) => projects.refresh(p(idParam, req.params).id));
  app.put('/api/projects/:id/skills', async (req) => projects.setSkills(p(idParam, req.params).id, p(ProjectSkillsUpdate, req.body).skillIds));
  app.delete('/api/projects/:id', async (req, reply) => {
    projects.remove(p(idParam, req.params).id);
    return reply.code(204).send();
  });

  /* --------------------------- Sincronização --------------------------- */

  app.get('/api/sync/state', async () => sync.state());
  app.post('/api/sync/missing', async (req) => ({ missing: sync.missing(p(z.object({ hashes: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(20000) }), req.body).hashes) }));
  app.get('/api/blobs/:hash', async (req, reply) => {
    const { hash } = p(z.object({ hash: z.string().regex(/^[a-f0-9]{64}$/) }), req.params);
    return reply.type('application/octet-stream').send(sync.blob(hash));
  });
  app.post('/api/sync/merge', { bodyLimit: 80 * 1024 * 1024 }, async (req) => {
    return sync.merge(p(MergeRequest, req.body));
  });

  /* ------------------------- Smart Skill Router ------------------------ */

  const RouterInput = z.object({ mode: z.enum(['manual', 'assisted', 'automatic']), platformIds: z.array(z.string().max(60)).min(1).max(10) });
  app.get('/api/projects/:id/router', async (req) => router.config(p(idParam, req.params).id));
  app.post('/api/projects/:id/router/plan', async (req) => {
    const b = p(RouterInput, req.body);
    return router.plan(p(idParam, req.params).id, b.mode, b.platformIds);
  });
  app.post('/api/projects/:id/router/apply', async (req) => {
    const b = p(RouterInput, req.body);
    return router.apply(p(idParam, req.params).id, b.mode, b.platformIds);
  });
  app.post('/api/projects/:id/router/detach', async (req) => {
    router.detach(p(idParam, req.params).id);
    return { ok: true };
  });
  app.get('/api/projects/:id/router/events', async (req) => router.events(p(idParam, req.params).id));
  app.get('/api/router/events', async () => router.events(null));
  app.post('/api/router/hook', async (req) =>
    router.hook(p(z.object({ event: z.enum(['prompt', 'used']), platformId: z.string().max(60), cwd: z.string().max(1000), prompt: z.string().max(20000).optional(), skill: z.string().max(200).optional() }), req.body)),
  );

  app.get('/api/profiles', async () => router.profiles());
  app.post('/api/profiles', async (req) =>
    router.saveProfile(p(z.object({ id: z.string().uuid().optional(), name: z.string().trim().min(1).max(60), description: z.string().trim().max(300).default(''), skillIds: z.array(z.string().uuid()).max(500) }), req.body)),
  );
  app.delete('/api/profiles/:id', async (req, reply) => {
    router.deleteProfile(p(idParam, req.params).id);
    return reply.code(204).send();
  });
  app.post('/api/projects/:id/apply-profile', async (req) => {
    const b = p(z.object({ profileId: z.string().uuid(), mode: z.enum(['replace', 'merge']).default('merge') }), req.body);
    return router.applyProfile(p(idParam, req.params).id, b.profileId, b.mode);
  });

  /* ---------------------------- Configurações -------------------------- */

  app.get('/api/settings', async () => ({
    dataDir: config.dataDir,
    homeDir: config.homeDir,
    authorizedDirs: library.authorizedRoots().slice(1),
    storage: library.storageUsage(),
    allowedOrigins: [...config.allowedOrigins],
    deviceId: config.deviceId,
  }));
  app.patch('/api/settings', async (req) => {
    const body = p(z.object({ authorizedDirs: z.array(z.string().min(3).max(500)).max(20) }), req.body);
    const dirs = body.authorizedDirs.map((d) => path.resolve(d));
    for (const d of dirs) {
      if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) throw new HttpError(400, `Pasta inexistente: ${d}`);
      if (path.parse(d).root === d) throw new HttpError(400, 'Não é permitido autorizar a raiz de um disco');
    }
    library.setSetting('authorizedDirs', dirs);
    library.log('settings', 'Diretórios autorizados atualizados');
    return { authorizedDirs: dirs };
  });
  app.post('/api/backup', async (_req, reply) => {
    const file = path.join(config.dataDir, 'backups', `${new Date().toISOString().replace(/[:.]/g, '-')}-biblioteca.zip`);
    fs.writeFileSync(file, library.exportAll());
    library.log('backup', 'Backup completo da biblioteca criado');
    return reply.send({ file });
  });

  /* ---------------------- Interface (build de produção) ---------------- */

  if (config.webDist) {
    await app.register(fastifyStatic, { root: config.webDist, index: false, wildcard: false, serve: true });
    const html = fs.readFileSync(path.join(config.webDist, 'index.html'));
    const serveIndex = (_req: FastifyRequest, reply: FastifyReply) =>
      reply
        .type('text/html; charset=utf-8')
        .header('Set-Cookie', `${SESSION_COOKIE}=${sessionValue}; HttpOnly; SameSite=Strict; Path=/api`)
        .header('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' https://*.supabase.co wss://*.supabase.co; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        .header('Cache-Control', 'no-store')
        .send(html);
    app.get('/', serveIndex);
    app.setNotFoundHandler((req, reply) => (req.url.startsWith('/api/') || req.method !== 'GET' ? reply.code(404).send({ error: 'Não encontrado' }) : serveIndex(req, reply)));
  }

  return { app, db, library, intelligence, projects, router, sync, autopilot, skillMap, config };
}
