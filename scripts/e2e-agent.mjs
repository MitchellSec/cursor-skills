// Sobe o agente para os testes E2E com uma pasta de dados limpa.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const home = process.env.CURSOR_HOME;
if (!home || !home.includes('cursor-e2e')) throw new Error('CURSOR_HOME de teste ausente');
fs.rmSync(home, { recursive: true, force: true });
const child = spawn(process.execPath, ['--import', 'tsx', 'apps/agent/src/index.ts'], { stdio: 'inherit', env: process.env });
const stop = () => child.kill();
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
child.on('exit', (code) => process.exit(code ?? 0));
