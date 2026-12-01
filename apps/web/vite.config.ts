import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/*
 * Em desenvolvimento, o Vite encaminha /api para o agente local e injeta o token no proxy.
 * O token nunca chega ao navegador.
 */
const dataDir = process.env.CURSOR_HOME ?? path.join(os.homedir(), '.cursor-skills');
const agentPort = Number(process.env.CURSOR_AGENT_PORT ?? 4317);
function token(): string {
  try {
    return fs.readFileSync(path.join(dataDir, 'agent-token'), 'utf8').trim();
  } catch {
    return '';
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${agentPort}`,
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (req) => {
            const t = token();
            if (t) req.setHeader('Authorization', `Bearer ${t}`);
            req.setHeader('Origin', 'http://localhost:5173');
          });
        },
      },
    },
  },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 900 },
});
