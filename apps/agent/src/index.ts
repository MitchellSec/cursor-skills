#!/usr/bin/env node
import { loadConfig } from './config.ts';
import { AGENT_VERSION, buildAgent } from './server.ts';

const config = loadConfig();
const agent = await buildAgent(config, { logger: process.env.CURSOR_LOG === '1' });

try {
  // Escuta somente em 127.0.0.1: o agente nunca é exposto na rede.
  await agent.app.listen({ host: config.host, port: config.port });
} catch (err) {
  const e = err as NodeJS.ErrnoException;
  console.error(e.code === 'EADDRINUSE' ? `A porta ${config.port} já está em uso. Outro agente do Cursor está rodando?` : e.message);
  process.exit(1);
}

const url = `http://127.0.0.1:${config.port}`;
console.log(`Cursor Agent ${AGENT_VERSION} em ${url}`);
console.log(`Dados: ${config.dataDir}`);
console.log(config.webDist ? `Interface: ${url}` : 'Interface: rode "npm run dev:web" (http://localhost:5173) ou "npm run build".');

const shutdown = async () => {
  agent.autopilot.stop();
  agent.intelligence.cancelAllOnExit();
  await agent.app.close();
  agent.db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
