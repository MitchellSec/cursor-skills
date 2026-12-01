import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

const MIGRATIONS: string[] = [
  `
  CREATE TABLE skills (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    summary TEXT,
    author TEXT,
    category TEXT,
    subcategory TEXT,
    tags TEXT NOT NULL DEFAULT '[]',
    source_type TEXT NOT NULL,
    source_url TEXT,
    repository TEXT,
    version TEXT,
    license TEXT,
    dependencies TEXT NOT NULL DEFAULT '[]',
    favorite INTEGER NOT NULL DEFAULT 0,
    classified_by TEXT,
    analyzed_hash TEXT,
    risk_level TEXT NOT NULL DEFAULT 'none',
    risks TEXT NOT NULL DEFAULT '[]',
    content_hash TEXT NOT NULL,
    current_version INTEGER NOT NULL DEFAULT 1,
    imported_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX skills_slug ON skills(slug);
  CREATE INDEX skills_hash ON skills(content_hash);

  CREATE TABLE skill_versions (
    skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    version_no INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    content_hash TEXT NOT NULL,
    manifest TEXT NOT NULL,
    PRIMARY KEY (skill_id, version_no)
  );

  CREATE TABLE skill_platforms (
    skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    platform_id TEXT NOT NULL,
    status TEXT NOT NULL,
    adapted_manifest TEXT,
    changes TEXT NOT NULL DEFAULT '[]',
    issues TEXT NOT NULL DEFAULT '[]',
    saved_at TEXT NOT NULL,
    PRIMARY KEY (skill_id, platform_id)
  );

  CREATE TABLE installations (
    id TEXT PRIMARY KEY,
    skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    platform_id TEXT NOT NULL,
    scope TEXT NOT NULL,
    project_id TEXT,
    path TEXT NOT NULL,
    version_no INTEGER NOT NULL,
    device_id TEXT NOT NULL,
    installed_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX installations_target ON installations(platform_id, path);

  CREATE TABLE custom_platforms (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    user_dir TEXT NOT NULL,
    project_dir TEXT
  );

  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE,
    languages TEXT NOT NULL DEFAULT '[]',
    frameworks TEXT NOT NULL DEFAULT '[]',
    dependencies TEXT NOT NULL DEFAULT '[]',
    git_remote TEXT,
    platforms TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  CREATE TABLE project_skills (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    PRIMARY KEY (project_id, skill_id)
  );

  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    kind TEXT NOT NULL,
    message TEXT NOT NULL,
    skill_id TEXT
  );

  CREATE TABLE ai_cache (key TEXT PRIMARY KEY, result TEXT NOT NULL, created_at TEXT NOT NULL);

  CREATE TABLE classification_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    at TEXT NOT NULL,
    engine TEXT NOT NULL,
    model TEXT,
    result TEXT NOT NULL,
    applied INTEGER NOT NULL DEFAULT 1
  );
  `,
  `
  -- Exclusões locais, propagadas para a nuvem na sincronização.
  CREATE TABLE deletions (skill_id TEXT PRIMARY KEY, at TEXT NOT NULL);

  -- Perfis reutilizáveis de Skills (ex.: "Frontend", "API segura").
  CREATE TABLE profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    skill_ids TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  -- Smart Skill Router por projeto.
  ALTER TABLE projects ADD COLUMN router_mode TEXT NOT NULL DEFAULT 'manual';
  ALTER TABLE projects ADD COLUMN router_platforms TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE projects ADD COLUMN router_applied_at TEXT;

  -- Eventos dos hooks: recomendações entregues e Skills comprovadamente usadas.
  CREATE TABLE router_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    kind TEXT NOT NULL,
    platform_id TEXT NOT NULL,
    project_id TEXT,
    skill_name TEXT,
    detail TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX router_events_project ON router_events(project_id, id);
  `,
  `
  -- Coleções do Skill Map: seleções reutilizáveis com preferências de exportação.
  CREATE TABLE collections (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    skill_ids TEXT NOT NULL DEFAULT '[]',
    platform_id TEXT NOT NULL DEFAULT 'claude-code',
    format TEXT NOT NULL DEFAULT 'zip',
    include_references INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  `,
];

export type Db = DatabaseSync;

export function openDb(dataDir: string): Db {
  const db = new DatabaseSync(path.join(dataDir, 'cursor.sqlite'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]!);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  return db;
}

export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const j = {
  parse<T>(v: unknown, fallback: T): T {
    if (typeof v !== 'string') return fallback;
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  },
  str: (v: unknown) => JSON.stringify(v),
};
