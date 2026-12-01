import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pullModel } from '@cursor/ai-engine';
import type { AutopilotState, AutopilotStatus } from '@cursor/shared';
import type { Db } from './db.ts';
import type { Intelligence } from './intelligence.ts';
import type { Library } from './library.ts';

/*
 * Preparação da Cursor Intelligence sob demanda.
 * A IA só roda quando o usuário pede para organizar. Nesse momento, sem nenhum passo manual:
 * inicia o Ollama se estiver instalado e parado, baixa o modelo configurado se faltar e então
 * organiza. Sem Ollama, a organização usa o classificador por regras.
 * Nunca instala programas: instalar o Ollama é tarefa do instalador do Cursor.
 */

function ollamaCandidates(): string[] {
  const exe = process.platform === 'win32' ? 'ollama.exe' : 'ollama';
  const fromPath = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, exe));
  const known =
    process.platform === 'win32'
      ? [path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'Ollama', exe), path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Ollama', exe)]
      : process.platform === 'darwin'
        ? ['/Applications/Ollama.app/Contents/Resources/ollama', '/opt/homebrew/bin/ollama', '/usr/local/bin/ollama']
        : ['/usr/local/bin/ollama', '/usr/bin/ollama'];
  return [...(process.env.OLLAMA_BIN ? [process.env.OLLAMA_BIN] : []), ...known, ...fromPath];
}

export function findOllama(): string | null {
  return (
    ollamaCandidates().find((p) => {
      try {
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    }) ?? null
  );
}

export class Autopilot {
  private status: AutopilotStatus = { state: 'idle', message: 'A IA roda quando você pedir para organizar', progress: null, updatedAt: new Date().toISOString() };
  private running = false;
  private abort: AbortController | null = null;

  constructor(private db: Db, private library: Library, private intelligence: Intelligence) {}

  get(): AutopilotStatus {
    return this.status;
  }

  private set(state: AutopilotState, message: string, progress: number | null = null): void {
    this.status = { state, message, progress, updatedAt: new Date().toISOString() };
  }

  stop(): void {
    this.abort?.abort();
  }

  private async waitReachable(ms: number): Promise<boolean> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if ((await this.intelligence.status(true)).reachable) return true;
      await new Promise((r) => setTimeout(r, 1000));
    }
    return false;
  }

  /** Deixa o Ollama e o modelo prontos. Retorna false quando só as regras estão disponíveis. */
  async prepare(): Promise<boolean> {
    const s = this.intelligence.settings();
    if (!s.enabled) return false;
    let st = await this.intelligence.status(true);
    if (!st.reachable) {
      if (!s.autoManage) return false;
      const local = /^http:\/\/(127\.0\.0\.1|localhost):11434\/?$/.test(s.baseUrl);
      const bin = local ? findOllama() : null;
      if (!bin) {
        this.set('ollama-missing', 'Ollama não encontrado: organizando com o classificador por regras.');
        return false;
      }
      this.set('starting-ollama', 'Iniciando o Ollama…');
      // Caminho de executável conhecido e argumento fixo: nada vem da interface.
      const child = spawn(bin, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true });
      child.on('error', () => undefined);
      child.unref();
      if (!(await this.waitReachable(20_000))) {
        this.set('error', 'O Ollama não respondeu após iniciar: organizando com regras.');
        return false;
      }
      st = await this.intelligence.status(true);
    }
    if (!st.modelInstalled) {
      if (!s.autoManage) return false;
      this.set('pulling-model', `Baixando o modelo ${s.model} (só na primeira vez)…`, 0);
      this.abort = new AbortController();
      await pullModel(s.baseUrl, s.model, (p) => this.set('pulling-model', `Baixando o modelo ${s.model} (só na primeira vez)…`, p), this.abort.signal);
      this.library.log('ai', `Modelo ${s.model} baixado`);
      await this.intelligence.status(true);
    }
    return true;
  }

  /** Organiza a pedido do usuário: prepara a IA e classifica. Edições manuais são respeitadas. */
  async organize(target: string[] | 'pending' | 'all', forceApply = false): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.prepare().catch((err: Error) => {
        this.set('error', `Não foi possível preparar a IA (${err.message}): organizando com regras.`);
        return false;
      });
      const ids = target === 'pending' ? this.library.pendingAnalysis() : target === 'all' ? this.library.list().map((x) => x.id) : target;
      this.set('organizing', `Organizando ${ids.length} Skill(s)…`);
      const job = this.intelligence.enqueue(ids, { forceApply: forceApply || target === 'all' });
      await this.intelligence.waitFor(job.id);
      const done = this.intelligence.listJobs().find((j) => j.id === job.id);
      this.set('ready', done?.engine === 'ai' ? `Organização concluída com ${this.intelligence.settings().model}` : 'Organização concluída com o classificador por regras');
    } finally {
      this.running = false;
      this.abort = null;
    }
  }
}
