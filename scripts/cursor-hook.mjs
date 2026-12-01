#!/usr/bin/env node
// Hook do Claude Code para o Smart Skill Router do Cursor.
//   prompt -> UserPromptSubmit: imprime Skills recomendadas (vira contexto da conversa)
//   used   -> PostToolUse (matcher "Skill"): registra a Skill realmente usada
// Falhas são silenciosas: o hook nunca bloqueia nem altera o pedido do usuário.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const mode = process.argv[2] === 'used' ? 'used' : 'prompt';
const dataDir = process.env.CURSOR_HOME ?? path.join(os.homedir(), '.cursor-skills');
const port = Number(process.env.CURSOR_AGENT_PORT ?? 4317);

async function readStdin() {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data ? JSON.parse(data) : {};
}

try {
  const input = await readStdin();
  const token = fs.readFileSync(path.join(dataDir, 'agent-token'), 'utf8').trim();
  const ti = input.tool_input ?? {};
  const body = {
    event: mode,
    platformId: 'claude-code',
    cwd: input.cwd ?? process.cwd(),
    prompt: mode === 'prompt' ? String(input.prompt ?? '') : undefined,
    skill: mode === 'used' ? String(ti.skill ?? ti.command ?? ti.name ?? '') : undefined,
  };
  const res = await fetch(`http://127.0.0.1:${port}/api/router/hook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(3000),
  });
  if (res.ok && mode === 'prompt') {
    const { context } = await res.json();
    if (context) process.stdout.write(context);
  }
} catch {
  // Agente desligado ou token ausente: segue sem recomendações.
}
process.exit(0);
