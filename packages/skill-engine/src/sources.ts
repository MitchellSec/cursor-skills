import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { DEFAULT_LIMITS, extractZip, LimitError, subtree, type FileMap, type Limits } from './archive.ts';
import { readFolder } from './analyze.ts';

const execFileAsync = promisify(execFile);

export interface GitHubRef {
  owner: string;
  repo: string;
  ref: string | null;
  subpath: string;
}

const SEG = /^[A-Za-z0-9_.-]{1,100}$/;

/** Interpreta URLs do GitHub: repositório, /tree/<ref>/<pasta> ou /blob/<ref>/<arquivo>. */
export function parseGitHubUrl(input: string): GitHubRef {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error('URL inválida');
  }
  if (url.protocol !== 'https:' || !['github.com', 'www.github.com'].includes(url.hostname)) {
    throw new Error('Use uma URL https://github.com/…');
  }
  const parts = url.pathname.split('/').filter(Boolean);
  const [owner, rawRepo, kind, ref, ...rest] = parts;
  const repo = rawRepo?.replace(/\.git$/, '');
  if (!owner || !repo || !SEG.test(owner) || !SEG.test(repo)) throw new Error('URL do GitHub sem dono/repositório');
  if (kind && kind !== 'tree' && kind !== 'blob') throw new Error('Formato de URL do GitHub não suportado');
  if (ref && !/^[A-Za-z0-9_./-]{1,200}$/.test(ref)) throw new Error('Referência (branch/tag) inválida');
  let subpath = rest.map(decodeURIComponent).join('/');
  if (kind === 'blob') {
    // Aponta para um arquivo: usa a pasta que o contém.
    subpath = subpath.includes('/') ? subpath.slice(0, subpath.lastIndexOf('/')) : '';
  }
  if (subpath.split('/').some((s) => s === '..')) throw new Error('Caminho inválido na URL');
  return { owner, repo, ref: ref ?? null, subpath };
}

const ALLOWED_DOWNLOAD_HOSTS = new Set(['codeload.github.com', 'github.com', 'api.github.com']);

async function fetchLimited(url: string, maxBytes: number, signal?: AbortSignal): Promise<Buffer> {
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    const u = new URL(current);
    if (u.protocol !== 'https:' || !ALLOWED_DOWNLOAD_HOSTS.has(u.hostname)) throw new Error(`Host não permitido: ${u.hostname}`);
    const res = await fetch(current, {
      redirect: 'manual',
      signal: signal ?? AbortSignal.timeout(60_000),
      headers: { 'User-Agent': 'cursor-skill-manager', Accept: 'application/zip, application/octet-stream' },
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('Redirecionamento sem destino');
      current = new URL(loc, current).toString();
      continue;
    }
    if (res.status === 404) throw new Error('Repositório ou referência não encontrados (ou repositório privado)');
    if (!res.ok || !res.body) throw new Error(`Falha no download (HTTP ${res.status})`);
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > maxBytes) throw new LimitError('Download excede o tamanho máximo');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > maxBytes) throw new LimitError('Download excede o tamanho máximo');
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  throw new Error('Redirecionamentos demais');
}

/** Remove o diretório raiz único que arquivos do GitHub/ZIPs costumam ter. */
export function stripSingleRoot(files: FileMap): FileMap {
  const tops = new Set([...files.keys()].map((k) => (k.includes('/') ? k.split('/')[0] : '')));
  if (tops.size === 1) {
    const [top] = [...tops];
    if (top) return subtree(files, top);
  }
  return files;
}

export async function downloadGitHub(ref: GitHubRef, limits: Limits = DEFAULT_LIMITS): Promise<FileMap> {
  const target = ref.ref ?? 'HEAD';
  const url = `https://codeload.github.com/${ref.owner}/${ref.repo}/zip/${encodeURI(target)}`;
  const zip = await fetchLimited(url, limits.maxTotalBytes);
  const all = stripSingleRoot(extractZip(zip, limits));
  if (!ref.subpath) return all;
  const sub = subtree(all, ref.subpath);
  if (sub.size === 0) throw new Error(`A pasta "${ref.subpath}" não existe no repositório`);
  return sub;
}

/** Aceita apenas URLs https de Git; impede opções injetadas (ex.: "--upload-pack"). */
export function validateGitUrl(input: string): string {
  const trimmed = input.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error('URL Git inválida (use https://…)');
  }
  if (url.protocol !== 'https:') throw new Error('Somente repositórios https:// são aceitos');
  if (url.username || url.password) throw new Error('Não inclua credenciais na URL');
  if (trimmed.startsWith('-') || /\s/.test(trimmed)) throw new Error('URL Git inválida');
  return url.toString();
}

/** Clona superficialmente sem hooks, sem submódulos e sem LFS; lê os arquivos e apaga o clone. */
export async function cloneGit(rawUrl: string, limits: Limits = DEFAULT_LIMITS): Promise<FileMap> {
  const url = validateGitUrl(rawUrl);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cursor-git-'));
  try {
    await execFileAsync(
      'git',
      [
        '-c', 'core.hooksPath=/dev/null',
        '-c', 'protocol.file.allow=never',
        '-c', 'core.symlinks=false',
        'clone', '--depth', '1', '--no-tags', '--single-branch', '--recurse-submodules=no', '--', url, dir,
      ],
      { timeout: 120_000, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1' } },
    );
    return await readFolder(dir, limits);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
