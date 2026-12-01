import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Project } from '@cursor/shared';
import { j, tx, type Db } from './db.ts';
import { HttpError } from './errors.ts';
import type { Library } from './library.ts';

const LANG_BY_EXT: Record<string, string> = {
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.js': 'JavaScript', '.jsx': 'JavaScript', '.mjs': 'JavaScript',
  '.py': 'Python', '.go': 'Go', '.rs': 'Rust', '.java': 'Java', '.kt': 'Kotlin', '.cs': 'C#', '.cpp': 'C++', '.c': 'C',
  '.rb': 'Ruby', '.php': 'PHP', '.swift': 'Swift', '.dart': 'Dart', '.gd': 'GDScript', '.lua': 'Lua', '.vue': 'Vue', '.svelte': 'Svelte',
};

const FRAMEWORKS: [string, string][] = [
  ['react', 'React'], ['next', 'Next.js'], ['vue', 'Vue'], ['svelte', 'Svelte'], ['@angular/core', 'Angular'], ['vite', 'Vite'],
  ['tailwindcss', 'Tailwind CSS'], ['express', 'Express'], ['fastify', 'Fastify'], ['@nestjs/core', 'NestJS'], ['electron', 'Electron'],
  ['react-native', 'React Native'], ['expo', 'Expo'], ['phaser', 'Phaser'], ['three', 'Three.js'], ['@supabase/supabase-js', 'Supabase'], ['prisma', 'Prisma'],
];

/** Detecta linguagens, frameworks, dependências, Git e IAs usadas em um projeto, sem executar nada. */
export function inspectProject(dir: string): Omit<Project, 'id' | 'skillIds' | 'createdAt'> {
  const exists = (p: string) => fs.existsSync(path.join(dir, p));
  const counts = new Map<string, number>();
  let scanned = 0;
  const walk = (d: string, depth: number) => {
    if (depth > 4 || scanned > 4000) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || ['node_modules', 'dist', 'build', 'target', 'vendor', '__pycache__', 'venv', '.venv'].includes(e.name)) continue;
      if (e.isDirectory()) walk(path.join(d, e.name), depth + 1);
      else if (e.isFile()) {
        scanned++;
        const lang = LANG_BY_EXT[path.extname(e.name).toLowerCase()];
        if (lang) counts.set(lang, (counts.get(lang) ?? 0) + 1);
      }
    }
  };
  walk(dir, 0);
  const languages = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([l]) => l);

  const deps: string[] = [];
  const frameworks = new Set<string>();
  if (exists('package.json')) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      const all = { ...pkg.dependencies, ...pkg.devDependencies };
      deps.push(...Object.keys(all));
      for (const [k, name] of FRAMEWORKS) if (k in all) frameworks.add(name);
    } catch {
      /* ignora package.json inválido */
    }
  }
  if (exists('requirements.txt')) {
    const req = fs.readFileSync(path.join(dir, 'requirements.txt'), 'utf8');
    for (const line of req.split(/\r?\n/)) {
      const m = /^([A-Za-z0-9_.-]+)/.exec(line.trim());
      if (m?.[1]) deps.push(m[1]);
    }
    if (/django/i.test(req)) frameworks.add('Django');
    if (/fastapi/i.test(req)) frameworks.add('FastAPI');
    if (/flask/i.test(req)) frameworks.add('Flask');
  }
  if (exists('project.godot')) frameworks.add('Godot');
  if (exists('Cargo.toml')) frameworks.add('Cargo');
  if (exists('go.mod')) frameworks.add('Go modules');

  let gitRemote: string | null = null;
  if (exists('.git/config')) {
    const cfg = fs.readFileSync(path.join(dir, '.git', 'config'), 'utf8');
    const m = /\[remote "origin"\][^[]*?url\s*=\s*(\S+)/.exec(cfg);
    gitRemote = m?.[1]?.replace(/\/\/[^@/]+@/, '//') ?? 'local';
  }

  const platforms: string[] = [];
  if (exists('CLAUDE.md') || exists('.claude')) platforms.push('claude-code');
  if (exists('AGENTS.md') || exists('.agents') || exists('.codex')) platforms.push('codex');
  if (exists('GEMINI.md') || exists('.gemini')) platforms.push('gemini-cli');
  if (exists('.github/copilot-instructions.md') || exists('.github/skills')) platforms.push('copilot');

  return { name: path.basename(dir), path: dir, languages, frameworks: [...frameworks], dependencies: deps.slice(0, 200), gitRemote, platforms };
}

export class Projects {
  constructor(private db: Db, private library: Library) {}

  private row(r: Record<string, unknown>): Project {
    const skillIds = (this.db.prepare('SELECT skill_id FROM project_skills WHERE project_id = ?').all(r.id as string) as { skill_id: string }[]).map((x) => x.skill_id);
    return {
      id: r.id as string,
      name: r.name as string,
      path: r.path as string,
      languages: j.parse(r.languages, []),
      frameworks: j.parse(r.frameworks, []),
      dependencies: j.parse(r.dependencies, []),
      gitRemote: (r.git_remote as string) ?? null,
      platforms: j.parse(r.platforms, []),
      skillIds,
      createdAt: r.created_at as string,
    };
  }

  list(): Project[] {
    return (this.db.prepare('SELECT * FROM projects ORDER BY name COLLATE NOCASE').all() as Record<string, unknown>[]).map((r) => this.row(r));
  }

  get(id: string): Project {
    const r = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!r) throw new HttpError(404, 'Projeto não encontrado');
    return this.row(r);
  }

  create(dir: string): Project {
    const abs = this.library.assertAuthorizedPath(dir);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new HttpError(400, 'A pasta do projeto não existe');
    const dup = this.db.prepare('SELECT id FROM projects WHERE path = ?').get(abs) as { id: string } | undefined;
    if (dup) return this.get(dup.id);
    const info = inspectProject(abs);
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO projects (id, name, path, languages, frameworks, dependencies, git_remote, platforms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, info.name, abs, j.str(info.languages), j.str(info.frameworks), j.str(info.dependencies), info.gitRemote, j.str(info.platforms), new Date().toISOString());
    this.library.log('project', `Projeto ${info.name} cadastrado`);
    return this.get(id);
  }

  refresh(id: string): Project {
    const p = this.get(id);
    const info = inspectProject(p.path);
    this.db.prepare('UPDATE projects SET languages = ?, frameworks = ?, dependencies = ?, git_remote = ?, platforms = ? WHERE id = ?').run(j.str(info.languages), j.str(info.frameworks), j.str(info.dependencies), info.gitRemote, j.str(info.platforms), id);
    return this.get(id);
  }

  setSkills(id: string, skillIds: string[]): Project {
    const p = this.get(id);
    tx(this.db, () => {
      this.db.prepare('DELETE FROM project_skills WHERE project_id = ?').run(id);
      const ins = this.db.prepare('INSERT OR IGNORE INTO project_skills (project_id, skill_id) SELECT ?, id FROM skills WHERE id = ?');
      for (const s of skillIds) ins.run(id, s);
    });
    this.library.log('project', `Skills do projeto ${p.name} atualizadas`);
    return this.get(id);
  }

  remove(id: string): void {
    const p = this.get(id);
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    this.library.log('project', `Projeto ${p.name} removido do Cursor (arquivos do projeto intactos)`);
  }
}
