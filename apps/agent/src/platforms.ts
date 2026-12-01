import { BUILTIN_ADAPTERS, customAdapter, type Detection, type PlatformAdapter } from '@cursor/platform-adapters';
import type { PlatformInfo } from '@cursor/shared';
import type { Db } from './db.ts';

export class PlatformRegistry {
  private detections = new Map<string, { at: number; value: Detection }>();

  constructor(private db: Db, private homeDir: string) {}

  all(): PlatformAdapter[] {
    const custom = this.db.prepare('SELECT id, name, user_dir, project_dir FROM custom_platforms ORDER BY name').all() as {
      id: string; name: string; user_dir: string; project_dir: string | null;
    }[];
    return [
      ...BUILTIN_ADAPTERS,
      ...custom.map((c) => customAdapter({ id: c.id, name: c.name, userSkillsDir: c.user_dir, projectSkillsDir: c.project_dir })),
    ];
  }

  get(id: string): PlatformAdapter {
    const a = this.all().find((p) => p.id === id);
    if (!a) throw Object.assign(new Error(`Plataforma desconhecida: ${id}`), { statusCode: 404 });
    return a;
  }

  async detect(adapter: PlatformAdapter, force = false): Promise<Detection> {
    const cached = this.detections.get(adapter.id);
    if (!force && cached && Date.now() - cached.at < 60_000) return cached.value;
    const value = await adapter.detect(this.homeDir);
    this.detections.set(adapter.id, { at: Date.now(), value });
    return value;
  }

  async info(force = false): Promise<PlatformInfo[]> {
    const adapters = this.all();
    const detections = await Promise.all(adapters.map((a) => this.detect(a, force)));
    return adapters.map((a, i) => ({
      id: a.id,
      name: a.name,
      builtin: a.builtin,
      userSkillsDir: a.userSkillsDir(this.homeDir),
      projectSkillsDir: a.projectSkillsDir(),
      configDir: detections[i]!.configDir,
      detected: detections[i]!.detected,
      version: detections[i]!.version,
      docsUrl: a.docsUrl,
      formatFamily: a.formatFamily,
    }));
  }
}
