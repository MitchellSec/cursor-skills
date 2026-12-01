// Sobe o agente local (com recarga) e a interface Vite juntos. Ctrl+C encerra ambos.
import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const run = (name, args) => {
  const child = spawn(isWin ? 'npm.cmd' : 'npm', args, { stdio: 'inherit', shell: isWin });
  child.on('exit', (code) => {
    console.log(`[${name}] encerrado (${code ?? 0})`);
    process.exit(code ?? 0);
  });
  return child;
};

const children = [run('agente', ['run', 'dev:agent']), run('web', ['run', 'dev:web'])];
const stop = () => children.forEach((c) => c.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
