import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isInside } from '@cursor/skill-engine';
import { j, type Db } from './db.ts';
import { HttpError } from './errors.ts';
import type { Intelligence } from './intelligence.ts';
import type { Library } from './library.ts';
import type { Projects } from './projects.ts';

/*
 * Smart Skill Router.
 * Usa apenas mecanismos oficiais de cada IA:
 * - Skills instaladas na pasta de Skills do projeto (descoberta automática pela descrição);
 * - um bloco gerenciado no arquivo de instruções do projeto (CLAUDE.md, AGENTS.md, GEMINI.md,
 *   .github/copilot-instructions.md);
 * - no modo automático do Claude Code, hooks UserPromptSubmit (contexto com recomendações) e
 *   PostToolUse com matcher "Skill" (registra o uso real).
 * O Cursor recomenda; quem decide usar uma Skill é a IA.
 */

export type RouterMode = 'manual' | 'assisted' | 'automatic';

const INSTRUCTION_FILE: Record<string, string> = {
  'claude-code': 'CLAUDE.md',
  codex: 'AGENTS.md',
  'gemini-cli': 'GEMINI.md',
  copilot: '.github/copilot-instructions.md',
};
const START = '<!-- cursor:skills:start -->';
const END = '<!-- cursor:skills:end -->';
const HOOK_MARK = 'cursor-hook.mjs';

export interface Profile {
  id: string;
  name: string;
  description: string;
  skillIds: string[];
  createdAt: string;
}

export interface RouterEvent {
  id: number;
  at: string;
  kind: 'recommended' | 'used';
  platformId: string;
  projectId: string | null;
  skillName: string | null;
  detail: string;
}

export interface PlannedChange {
  platformId: string;
  kind: 'install' | 'instructions' | 'hooks' | 'skip';
  target: string;
  description: string;
}

export class Router {
  constructor(
    private db: Db,
    private library: Library,
    private projects: Projects,
    private intelligence: Intelligence,
    private hookScript: string,
  ) {}

  /* ------------------------------ Perfis ------------------------------ */

  profiles(): Profile[] {
    return (this.db.prepare('SELECT * FROM profiles ORDER BY name COLLATE NOCASE').all() as Record<string, unknown>[]).map((r) => ({
      id: r.id as string,
      name: r.name as string,
      description: r.description as string,
      skillIds: j.parse<string[]>(r.skill_ids, []),
      createdAt: r.created_at as string,
    }));
  }

  saveProfile(input: { id?: string; name: string; description: string; skillIds: string[] }): Profile {
    const valid = input.skillIds.filter((id) => this.db.prepare('SELECT 1 FROM skills WHERE id = ?').get(id));
    const id = input.id ?? randomUUID();
    const dup = this.db.prepare('SELECT id FROM profiles WHERE name = ? AND id != ?').get(input.name, id);
    if (dup) throw new HttpError(409, 'Já existe um perfil com esse nome');
    this.db
      .prepare('INSERT INTO profiles (id, name, description, skill_ids, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, skill_ids = excluded.skill_ids')
      .run(id, input.name, input.description, j.str(valid), new Date().toISOString());
    this.library.log('profile', `Perfil ${input.name} salvo (${valid.length} Skills)`);
    return this.profiles().find((p) => p.id === id)!;
  }

  deleteProfile(id: string): void {
    this.db.prepare('DELETE FROM profiles WHERE id = ?').run(id);
  }

  applyProfile(projectId: string, profileId: string, mode: 'replace' | 'merge') {
    const profile = this.profiles().find((p) => p.id === profileId);
    if (!profile) throw new HttpError(404, 'Perfil não encontrado');
    const project = this.projects.get(projectId);
    const ids = mode === 'replace' ? profile.skillIds : [...new Set([...project.skillIds, ...profile.skillIds])];
    return this.projects.setSkills(projectId, ids);
  }

  /* ------------------------- Configuração por projeto ------------------------- */

  config(projectId: string): { mode: RouterMode; platformIds: string[]; appliedAt: string | null } {
    this.projects.get(projectId);
    const r = this.db.prepare('SELECT router_mode, router_platforms, router_applied_at FROM projects WHERE id = ?').get(projectId) as { router_mode: RouterMode; router_platforms: string; router_applied_at: string | null };
    return { mode: r.router_mode, platformIds: j.parse<string[]>(r.router_platforms, []), appliedAt: r.router_applied_at };
  }

  /** O que aplicar faria, sem tocar em nada. */
  plan(projectId: string, mode: RouterMode, platformIds: string[]): PlannedChange[] {
    const project = this.projects.get(projectId);
    const changes: PlannedChange[] = [];
    const skills = project.skillIds.map((id) => this.library.get(id));
    for (const pid of platformIds) {
      const adapter = this.library.platforms.get(pid);
      const dir = adapter.projectSkillsDir();
      if (!dir) {
        changes.push({ platformId: pid, kind: 'skip', target: '', description: `${adapter.name} não tem pasta de Skills por projeto` });
        continue;
      }
      for (const s of skills) {
        const link = s.platforms.find((p) => p.platformId === pid);
        if (link?.status === 'incompatible') {
          changes.push({ platformId: pid, kind: 'skip', target: s.name, description: `${s.name} não é compatível com ${adapter.name}` });
          continue;
        }
        changes.push({ platformId: pid, kind: 'install', target: path.join(project.path, ...dir.split('/'), s.slug), description: `${link ? 'Instalar' : 'Salvar para a IA e instalar'} ${s.name}` });
      }
      const file = INSTRUCTION_FILE[pid];
      if (file) changes.push({ platformId: pid, kind: 'instructions', target: path.join(project.path, ...file.split('/')), description: `Atualizar o bloco "Skills deste projeto" em ${file} (o restante do arquivo não muda)` });
      if (pid === 'claude-code' && mode === 'automatic') {
        changes.push({ platformId: pid, kind: 'hooks', target: path.join(project.path, '.claude', 'settings.json'), description: 'Adicionar hooks UserPromptSubmit (recomendações) e PostToolUse/Skill (registro de uso)' });
      }
    }
    return changes;
  }

  /** Aplica a integração: instala, escreve o bloco de instruções e, no automático, os hooks. Faz backup antes. */
  apply(projectId: string, mode: RouterMode, platformIds: string[]): { applied: PlannedChange[]; errors: string[] } {
    const project = this.projects.get(projectId);
    const planned = this.plan(projectId, mode, platformIds);
    const applied: PlannedChange[] = [];
    const errors: string[] = [];
    const skills = project.skillIds.map((id) => this.library.get(id));

    for (const pid of platformIds) {
      const adapter = this.library.platforms.get(pid);
      if (!adapter.projectSkillsDir()) continue;
      const usable: { name: string; description: string }[] = [];
      for (const s of skills) {
        let skill = s;
        if (!skill.platforms.some((p) => p.platformId === pid)) skill = this.library.saveToPlatforms(skill.id, [pid]);
        const link = skill.platforms.find((p) => p.platformId === pid);
        if (!link || link.status === 'incompatible') continue;
        try {
          this.library.install(skill.id, pid, 'project', projectId, false);
          usable.push({ name: skill.slug, description: skill.summary ?? skill.description });
        } catch (err) {
          errors.push(`${skill.name} em ${adapter.name}: ${(err as Error).message}`);
        }
      }
      const file = INSTRUCTION_FILE[pid];
      if (file) {
        this.writeBlock(path.join(project.path, ...file.split('/')), usable, project.path);
      }
      if (pid === 'claude-code') {
        const settings = path.join(project.path, '.claude', 'settings.json');
        if (mode === 'automatic') this.writeHooks(settings, project.path);
        else this.removeHooks(settings, project.path);
      }
    }
    applied.push(...planned.filter((c) => c.kind !== 'skip'));
    this.db.prepare('UPDATE projects SET router_mode = ?, router_platforms = ?, router_applied_at = ? WHERE id = ?').run(mode, j.str(platformIds), new Date().toISOString(), projectId);
    this.library.log('router', `Smart Skill Router aplicado em ${project.name} (${mode === 'automatic' ? 'automático' : mode === 'assisted' ? 'assistido' : 'manual'})`);
    return { applied, errors };
  }

  /** Remove o bloco de instruções e os hooks do Cursor. Skills instaladas são desinstaladas à parte. */
  detach(projectId: string): void {
    const project = this.projects.get(projectId);
    for (const file of Object.values(INSTRUCTION_FILE)) {
      const p = path.join(project.path, ...file.split('/'));
      if (fs.existsSync(p)) this.writeBlock(p, null, project.path);
    }
    this.removeHooks(path.join(project.path, '.claude', 'settings.json'), project.path);
    this.db.prepare("UPDATE projects SET router_mode = 'manual', router_applied_at = NULL WHERE id = ?").run(projectId);
    this.library.log('router', `Integração do Smart Skill Router removida de ${project.name}`);
  }

  private backup(file: string): void {
    if (!fs.existsSync(file)) return;
    const dest = path.join(this.library.config.dataDir, 'backups', `${new Date().toISOString().replace(/[:.]/g, '-')}-${path.basename(file)}`);
    fs.copyFileSync(file, dest);
  }

  private assertInProject(file: string, root: string): void {
    if (!isInside(root, file)) throw new HttpError(400, 'Arquivo fora do projeto');
  }

  /** Escreve (ou remove, com items = null) somente o trecho entre os marcadores do Cursor. */
  writeBlock(file: string, items: { name: string; description: string }[] | null, root: string): void {
    this.assertInProject(file, root);
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const eol = current.includes('\r\n') ? '\r\n' : '\n';
    const block = items
      ? [
          START,
          '## Skills deste projeto',
          '',
          'Gerenciadas pelo Cursor. Use a Skill correspondente quando a tarefa combinar com a descrição:',
          '',
          ...(items.length ? items.map((i) => `- **${i.name}**: ${i.description.replace(/\s+/g, ' ').slice(0, 200)}`) : ['- Nenhuma Skill associada.']),
          END,
        ].join(eol)
      : '';
    const re = new RegExp(`${START}[\\s\\S]*?${END}\\r?\\n?`);
    let next: string;
    if (re.test(current)) next = current.replace(re, block ? `${block}${eol}` : '');
    else if (block) next = `${current}${current && !current.endsWith('\n') ? eol : ''}${current ? eol : ''}${block}${eol}`;
    else return;
    if (next === current) return;
    this.backup(file);
    if (!next.trim() && !current.replace(re, '').trim()) {
      fs.rmSync(file, { force: true }); // o arquivo só existia por causa do bloco
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, next);
  }

  private readSettings(file: string): Record<string, unknown> {
    if (!fs.existsSync(file)) return {};
    try {
      const v = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
      return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    } catch {
      throw new HttpError(409, `${file} não é um JSON válido; corrija-o antes de ativar o modo automático`);
    }
  }

  private hookCommand(arg: 'prompt' | 'used'): string {
    return `node "${this.hookScript}" ${arg}`;
  }

  writeHooks(file: string, root: string): void {
    this.assertInProject(file, root);
    const settings = this.readSettings(file);
    const hooks = (settings.hooks && typeof settings.hooks === 'object' ? settings.hooks : {}) as Record<string, unknown[]>;
    const strip = (list: unknown[] | undefined) => (list ?? []).filter((h) => !JSON.stringify(h).includes(HOOK_MARK));
    hooks.UserPromptSubmit = [...strip(hooks.UserPromptSubmit), { hooks: [{ type: 'command', command: this.hookCommand('prompt'), timeout: 5 }] }];
    hooks.PostToolUse = [...strip(hooks.PostToolUse), { matcher: 'Skill', hooks: [{ type: 'command', command: this.hookCommand('used'), timeout: 5 }] }];
    settings.hooks = hooks;
    this.backup(file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  }

  removeHooks(file: string, root: string): void {
    this.assertInProject(file, root);
    if (!fs.existsSync(file)) return;
    const settings = this.readSettings(file);
    const hooks = settings.hooks as Record<string, unknown[]> | undefined;
    if (!hooks || !JSON.stringify(hooks).includes(HOOK_MARK)) return;
    for (const k of Object.keys(hooks)) {
      hooks[k] = (hooks[k] ?? []).filter((h) => !JSON.stringify(h).includes(HOOK_MARK));
      if (hooks[k]!.length === 0) delete hooks[k];
    }
    if (Object.keys(hooks).length === 0) delete settings.hooks;
    this.backup(file);
    fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  }

  /* ------------------------------ Hooks ------------------------------ */

  private projectForCwd(cwd: string): string | null {
    const abs = path.resolve(cwd);
    const match = this.projects
      .list()
      .filter((p) => isInside(p.path, abs))
      .sort((a, b) => b.path.length - a.path.length)[0];
    return match?.id ?? null;
  }

  /** Chamado pelo hook: devolve o contexto a injetar (prompt) ou registra o uso (used). */
  hook(input: { event: 'prompt' | 'used'; platformId: string; cwd: string; prompt?: string; skill?: string }): { context: string } {
    const projectId = this.projectForCwd(input.cwd);
    const at = new Date().toISOString();
    if (input.event === 'used') {
      const name = (input.skill ?? '').slice(0, 100);
      if (name) this.db.prepare('INSERT INTO router_events (at, kind, platform_id, project_id, skill_name, detail) VALUES (?, ?, ?, ?, ?, ?)').run(at, 'used', input.platformId, projectId, name, '');
      return { context: '' };
    }
    const prompt = (input.prompt ?? '').trim();
    if (prompt.length < 12 || !projectId) return { context: '' };
    const installed = new Set(
      this.library
        .list()
        .filter((s) => s.installations.some((i) => i.platformId === input.platformId && (i.scope === 'user' || i.projectId === projectId)))
        .map((s) => s.id),
    );
    const recs = this.intelligence.recommend(prompt.slice(0, 2000), { projectId }).filter((r) => installed.has(r.skillId) && r.score >= 0.3).slice(0, 3);
    if (!recs.length) return { context: '' };
    const names = recs.map((r) => this.library.get(r.skillId).slug);
    this.db.prepare('INSERT INTO router_events (at, kind, platform_id, project_id, skill_name, detail) VALUES (?, ?, ?, ?, ?, ?)').run(at, 'recommended', input.platformId, projectId, names.join(', '), prompt.slice(0, 160));
    return { context: `Cursor (Smart Skill Router): para este pedido, estas Skills instaladas podem ser relevantes: ${names.join(', ')}. Use-as somente se combinarem com a tarefa.` };
  }

  events(projectId: string | null, limit = 50): RouterEvent[] {
    const rows = (projectId
      ? this.db.prepare('SELECT * FROM router_events WHERE project_id = ? ORDER BY id DESC LIMIT ?').all(projectId, limit)
      : this.db.prepare('SELECT * FROM router_events ORDER BY id DESC LIMIT ?').all(limit)) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as number,
      at: r.at as string,
      kind: r.kind as RouterEvent['kind'],
      platformId: r.platform_id as string,
      projectId: (r.project_id as string) ?? null,
      skillName: (r.skill_name as string) ?? null,
      detail: r.detail as string,
    }));
  }
}
