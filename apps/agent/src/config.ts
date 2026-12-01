import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface AgentConfig {
  dataDir: string;
  host: '127.0.0.1';
  port: number;
  token: string;
  deviceId: string;
  allowedOrigins: Set<string>;
  webDist: string | null;
  homeDir: string;
}

function readOrCreate(file: string, make: () => string): string {
  try {
    const v = fs.readFileSync(file, 'utf8').trim();
    if (v) return v;
  } catch {
    /* cria abaixo */
  }
  const v = make();
  fs.writeFileSync(file, v, { mode: 0o600 });
  return v;
}

export function loadConfig(overrides: Partial<Pick<AgentConfig, 'dataDir' | 'port' | 'homeDir'>> = {}): AgentConfig {
  const dataDir = path.resolve(overrides.dataDir ?? process.env.CURSOR_HOME ?? path.join(os.homedir(), '.cursor-skills'));
  fs.mkdirSync(path.join(dataDir, 'blobs'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
  const port = overrides.port ?? Number(process.env.CURSOR_AGENT_PORT ?? 4317);
  const token = readOrCreate(path.join(dataDir, 'agent-token'), () => randomBytes(32).toString('hex'));
  const deviceId = readOrCreate(path.join(dataDir, 'device-id'), () => randomUUID());
  const allowedOrigins = new Set<string>([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    // Interface oficial publicada na Vercel.
    'https://cursor-skills-tau.vercel.app',
    ...(process.env.CURSOR_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  ]);
  const distCandidate = path.resolve(import.meta.dirname, '../../web/dist');
  return {
    dataDir,
    host: '127.0.0.1',
    port,
    token,
    deviceId,
    allowedOrigins,
    webDist: fs.existsSync(path.join(distCandidate, 'index.html')) ? distCandidate : null,
    homeDir: overrides.homeDir ?? os.homedir(),
  };
}
