// Gera o build publicado (apps/web/dist-vercel) com o pacote de download do Cursor.
// Uso: node scripts/package.mjs
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { zipSync } from 'fflate';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'apps', 'web', 'dist-vercel');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

execSync(`${npm} run build -w @cursor/web -- --mode vercel --outDir dist-vercel --emptyOutDir`, { cwd: root, stdio: 'inherit', shell: true });

// Imagens do README servidas pelo site publicado (o README aponta para /readme/*.png).
fs.cpSync(path.join(root, 'docs', 'images'), path.join(out, 'readme'), { recursive: true });

// Pacote do projeto para quem acessa a interface publicada e precisa do agente local.
// Só entra o que o Git versiona: arquivos ignorados (.env, .env.vercel, caches, builds) ficam fora.
const SKIP = /(^|\/)(\.claude|\.impeccable)(\/|$)/;
const files = {};
const tracked = execSync('git ls-files -z', { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
for (const rel of tracked) {
  const abs = path.join(root, rel);
  if (SKIP.test(rel) || !fs.existsSync(abs)) continue;
  files[`cursor/${rel}`] = fs.readFileSync(abs);
}
fs.mkdirSync(path.join(out, 'download'), { recursive: true });
const zip = zipSync(files, { level: 9 });
fs.writeFileSync(path.join(out, 'download', 'cursor.zip'), zip);

fs.writeFileSync(
  path.join(out, 'vercel.json'),
  JSON.stringify(
    {
      // Arquivos existentes são servidos primeiro; o resto cai no app (rotas do React).
      rewrites: [{ source: '/(.*)', destination: '/index.html' }],
      headers: [
        {
          source: '/(.*)',
          headers: [
            { key: 'X-Content-Type-Options', value: 'nosniff' },
            { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
            { key: 'X-Frame-Options', value: 'DENY' },
            { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
            {
              key: 'Content-Security-Policy',
              value: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' http://127.0.0.1:4317 https://api.github.com https://raw.githubusercontent.com https://*.supabase.co wss://*.supabase.co; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
            },
          ],
        },
        { source: '/assets/(.*)', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
      ],
    },
    null,
    2,
  ),
);
console.log(`Pronto: ${path.relative(root, out)} (${Object.keys(files).length} arquivos no pacote, ${(zip.byteLength / 1024).toFixed(0)} KB)`);
