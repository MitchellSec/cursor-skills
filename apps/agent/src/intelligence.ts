import { randomUUID } from 'node:crypto';
import {
  classifyByRules,
  classifyWithOllama,
  DEFAULT_AI_SETTINGS,
  findDuplicates,
  modelInstalled,
  ollamaStatus,
  recommendForTask,
  TaskQueue,
  unloadModel,
  type OllamaStatus,
  type SimilarityDoc,
} from '@cursor/ai-engine';
import type { AiJob, AiSettings, Classification, DuplicateGroup, Recommendation, Skill } from '@cursor/shared';
import { parseSkillMd, skillMdKey } from '@cursor/skill-engine';
import { j, type Db } from './db.ts';
import { HttpError } from './errors.ts';
import type { Library } from './library.ts';

export interface HistoryEntry {
  id: number;
  skillId: string;
  skillName: string;
  at: string;
  engine: 'ai' | 'rules';
  model: string | null;
  result: Classification;
  applied: boolean;
}

export class Intelligence {
  private queue = new TaskQueue(1);
  private jobs = new Map<string, AiJob>();
  private lastStatus: { at: number; value: OllamaStatus } | null = null;

  constructor(private db: Db, private library: Library) {
    this.queue.concurrency = this.settings().maxConcurrent;
    // Quando a fila esvazia, garante que o modelo saia da memória (se configurado).
    this.queue.setIdleHandler(() => {
      const s = this.settings();
      if (s.enabled && s.keepAliveSeconds === 0) void unloadModel(s.baseUrl, s.model);
    });
  }

  settings(): AiSettings {
    return { ...DEFAULT_AI_SETTINGS, ...j.parse<Partial<AiSettings>>(this.library.getSetting('ai'), {}) };
  }

  updateSettings(patch: Partial<AiSettings>): AiSettings {
    const next = { ...this.settings(), ...patch };
    this.library.setSetting('ai', next);
    this.queue.concurrency = next.maxConcurrent;
    this.lastStatus = null;
    return next;
  }

  async status(force = false): Promise<OllamaStatus & { model: string; modelInstalled: boolean; enabled: boolean }> {
    const s = this.settings();
    if (force || !this.lastStatus || Date.now() - this.lastStatus.at > 10_000) {
      this.lastStatus = { at: Date.now(), value: await ollamaStatus(s.baseUrl) };
    }
    const v = this.lastStatus.value;
    return { ...v, model: s.model, modelInstalled: modelInstalled(v, s.model), enabled: s.enabled };
  }

  async unload(): Promise<void> {
    const s = this.settings();
    await unloadModel(s.baseUrl, s.model);
    this.lastStatus = null;
  }

  /** Aguarda um job terminar (usado pelo piloto automático). */
  async waitFor(jobId: string, timeoutMs = 30 * 60_000): Promise<AiJob | undefined> {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const job = this.jobs.get(jobId);
      if (!job || !['queued', 'running'].includes(job.status)) return job;
      await new Promise((r) => setTimeout(r, 500));
    }
    return this.jobs.get(jobId);
  }

  cancelAllOnExit(): void {
    this.queue.cancelAll();
  }

  listJobs(): AiJob[] {
    return [...this.jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50);
  }

  cancel(jobId: string): boolean {
    const job = this.jobs.get(jobId);
    if (!job) return false;
    if (job.status === 'queued' || job.status === 'running') {
      job.status = 'cancelled';
      job.finishedAt = new Date().toISOString();
    }
    return this.queue.cancel(jobId);
  }

  private skillInput(skill: Skill): { name: string; description: string; body: string } {
    const files = this.library.currentFiles(skill);
    const key = skillMdKey(files);
    const body = key ? parseSkillMd(files.get(key)!.toString('utf8')).body : '';
    return { name: skill.name, description: skill.description, body };
  }

  /** Classifica uma Skill: Ollama quando disponível, regras como alternativa. Resultado sempre validado. */
  async classify(skill: Skill, signal?: AbortSignal): Promise<Classification> {
    const s = this.settings();
    const input = this.skillInput(skill);
    const cacheKey = `${skill.contentHash}:${s.enabled ? s.model : 'rules'}:${s.economyMode ? 'eco' : 'full'}`;
    const cached = this.db.prepare('SELECT result FROM ai_cache WHERE key = ?').get(cacheKey) as { result: string } | undefined;
    if (cached) {
      const hit = j.parse<Classification | null>(cached.result, null);
      // Resultado por regras guardado antes de o modelo existir não vale quando a IA está ligada.
      if (hit && (hit.engine === 'ai' || !s.enabled)) return hit;
    }

    let result: Classification;
    const st = s.enabled ? await this.status() : null;
    if (st?.reachable && st.modelInstalled) {
      try {
        result = { ...(await classifyWithOllama(s, input, signal)), engine: 'ai', model: s.model };
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
        result = { ...classifyByRules(input), engine: 'rules', model: null };
      }
    } else {
      result = { ...classifyByRules(input), engine: 'rules', model: null };
    }
    // Só guarda no cache o que a IA produziu (ou o modo só-regras): um resultado por regras dado
    // enquanto o modelo baixava não pode impedir a classificação pela IA depois.
    if (result.engine === 'ai' || !s.enabled) this.db.prepare('INSERT OR REPLACE INTO ai_cache (key, result, created_at) VALUES (?, ?, ?)').run(cacheKey, j.str(result), new Date().toISOString());
    return result;
  }

  /** Aplica a classificação, salvo quando o usuário já classificou manualmente (vira sugestão). */
  private record(skill: Skill, c: Classification, forceApply: boolean): boolean {
    const apply = forceApply || skill.classifiedBy !== 'user';
    if (apply) {
      const tags = [...new Set([...c.tags])].slice(0, 10);
      this.db
        .prepare('UPDATE skills SET summary = ?, category = ?, subcategory = ?, tags = ?, classified_by = ?, analyzed_hash = ? WHERE id = ?')
        .run(c.summary, c.category, c.subcategory, j.str(tags), c.engine, skill.contentHash, skill.id);
    } else {
      this.db.prepare('UPDATE skills SET analyzed_hash = ? WHERE id = ?').run(skill.contentHash, skill.id);
    }
    this.db.prepare('INSERT INTO classification_history (skill_id, at, engine, model, result, applied) VALUES (?, ?, ?, ?, ?, ?)').run(skill.id, new Date().toISOString(), c.engine, c.model, j.str(c), apply ? 1 : 0);
    return apply;
  }

  /** Enfileira a análise das Skills informadas (ou das pendentes). Retorna o job. */
  enqueue(skillIds: string[] | 'pending' | 'all', opts: { forceApply?: boolean } = {}): AiJob {
    const ids = skillIds === 'pending' ? this.library.pendingAnalysis() : skillIds === 'all' ? this.library.list().map((s) => s.id) : skillIds;
    const job: AiJob = {
      id: randomUUID(),
      kind: ids.length > 1 || skillIds === 'all' ? 'reorganize' : 'classify',
      skillId: ids.length === 1 ? ids[0]! : null,
      status: 'queued',
      progress: 0,
      total: ids.length,
      engine: null,
      error: null,
      createdAt: new Date().toISOString(),
      finishedAt: null,
    };
    this.jobs.set(job.id, job);
    if (ids.length === 0) {
      job.status = 'done';
      job.finishedAt = job.createdAt;
      return job;
    }
    this.queue
      .push({
        id: job.id,
        run: async (signal) => {
          job.status = 'running';
          let applied = 0;
          for (const id of ids) {
            if (signal.aborted) throw new DOMException('Cancelado', 'AbortError');
            let skill: Skill;
            try {
              skill = this.library.get(id);
            } catch {
              job.progress++;
              continue;
            }
            const c = await this.classify(skill, signal);
            job.engine = job.engine === 'ai' ? 'ai' : c.engine;
            if (this.record(skill, c, opts.forceApply ?? skillIds === 'all')) applied++;
            job.progress++;
          }
          return applied;
        },
      })
      .then((applied) => {
        job.status = 'done';
        job.finishedAt = new Date().toISOString();
        this.library.log('ai', `Cursor Intelligence organizou ${applied} de ${job.total} Skill(s) (${job.engine === 'ai' ? 'IA local' : 'regras'})`);
      })
      .catch((err: Error) => {
        job.status = err.name === 'AbortError' ? 'cancelled' : 'failed';
        job.error = err.name === 'AbortError' ? null : err.message;
        job.finishedAt = new Date().toISOString();
      });
    return job;
  }

  history(limit = 50): HistoryEntry[] {
    return (this.db
      .prepare('SELECT h.*, s.name AS skill_name FROM classification_history h JOIN skills s ON s.id = h.skill_id ORDER BY h.id DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[]).map((r) => ({
      id: r.id as number,
      skillId: r.skill_id as string,
      skillName: r.skill_name as string,
      at: r.at as string,
      engine: r.engine as 'ai' | 'rules',
      model: (r.model as string) ?? null,
      result: j.parse<Classification>(r.result, {} as Classification),
      applied: Boolean(r.applied),
    }));
  }

  applyHistory(id: number): Skill {
    const row = this.db.prepare('SELECT * FROM classification_history WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) throw new HttpError(404, 'Sugestão não encontrada');
    const skill = this.library.get(row.skill_id as string);
    const c = j.parse<Classification>(row.result, {} as Classification);
    this.db.prepare('UPDATE skills SET summary = ?, category = ?, subcategory = ?, tags = ?, classified_by = ? WHERE id = ?').run(c.summary, c.category, c.subcategory, j.str(c.tags), c.engine, skill.id);
    this.db.prepare('UPDATE classification_history SET applied = 1 WHERE id = ?').run(id);
    this.library.log('ai', `Sugestão aplicada em ${skill.name}`, skill.id);
    return this.library.get(skill.id);
  }

  private docs(): SimilarityDoc[] {
    return this.library.list().map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      body: this.skillInput(s).body,
      tags: s.tags,
      category: s.category,
      subcategory: s.subcategory,
      contentHash: s.contentHash,
      installedOn: [...new Set(s.installations.map((i) => i.platformId))],
    }));
  }

  duplicates(): DuplicateGroup[] {
    return findDuplicates(this.docs());
  }

  recommend(task: string, opts: { platformId?: string; projectId?: string } = {}): Recommendation[] {
    let docs = this.docs();
    if (opts.platformId) {
      const allowed = new Set(this.library.list().filter((s) => s.platforms.some((p) => p.platformId === opts.platformId)).map((s) => s.id));
      docs = docs.filter((d) => allowed.has(d.id));
    }
    const recs = recommendForTask(task, docs);
    if (opts.projectId) {
      const linked = new Set((this.db.prepare('SELECT skill_id FROM project_skills WHERE project_id = ?').all(opts.projectId) as { skill_id: string }[]).map((r) => r.skill_id));
      for (const r of recs) if (linked.has(r.skillId)) {
        r.score = Math.round((r.score + 0.2) * 100) / 100;
        r.reasons.unshift('Associada ao projeto');
      }
      recs.sort((a, b) => b.score - a.score);
    }
    return recs;
  }
}
