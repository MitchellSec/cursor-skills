import os from 'node:os';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

// Agente em porta e pasta de dados próprias: os testes nunca tocam a biblioteca real.
const home = path.join(os.tmpdir(), 'cursor-e2e');
const port = 4399;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${port}`, channel: 'chrome', headless: true, trace: 'retain-on-failure' },
  webServer: {
    command: 'node scripts/e2e-agent.mjs',
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: false,
    env: { CURSOR_HOME: home, CURSOR_AGENT_PORT: String(port) },
    timeout: 60_000,
  },
});
