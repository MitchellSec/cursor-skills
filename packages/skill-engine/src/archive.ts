import { unzipSync } from 'fflate';
import { normalizeRelPath, UnsafePathError } from './paths.ts';

export interface Limits {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxFiles: 2000,
  maxFileBytes: 10 * 1024 * 1024,
  maxTotalBytes: 50 * 1024 * 1024,
};

export class LimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LimitError';
  }
}

export type FileMap = Map<string, Buffer>;

const IGNORED = /(^|\/)(\.git|node_modules|__MACOSX|\.DS_Store|Thumbs\.db)(\/|$)/;

export function isIgnoredPath(p: string): boolean {
  return IGNORED.test(p);
}

/**
 * Extrai um ZIP inteiramente em memória, com limites e proteção contra Zip Slip.
 * Links simbólicos (atributo Unix 0o120000) são descartados.
 */
export function extractZip(data: Uint8Array, limits: Limits = DEFAULT_LIMITS): FileMap {
  if (data.byteLength > limits.maxTotalBytes) throw new LimitError('Arquivo ZIP excede o tamanho máximo');
  const files: FileMap = new Map();
  let count = 0;
  let declaredTotal = 0;
  const unzipped = unzipSync(data, {
    filter(file) {
      if (file.name.endsWith('/')) return false;
      count++;
      if (count > limits.maxFiles) throw new LimitError(`O ZIP contém mais de ${limits.maxFiles} arquivos`);
      // Bomba de compressão: confere o tamanho declarado antes de descompactar.
      if (file.originalSize > limits.maxFileBytes) {
        throw new LimitError(`Arquivo grande demais no ZIP: ${file.name}`);
      }
      declaredTotal += file.originalSize;
      if (declaredTotal > limits.maxTotalBytes) throw new LimitError('Conteúdo descompactado excede o limite');
      return true;
    },
  });
  let total = 0;
  for (const [name, content] of Object.entries(unzipped)) {
    if (isIgnoredPath(name)) continue;
    let rel: string;
    try {
      rel = normalizeRelPath(name);
    } catch (err) {
      if (err instanceof UnsafePathError) throw new UnsafePathError(`ZIP rejeitado (Zip Slip): ${err.message}`);
      throw err;
    }
    if (content.byteLength > limits.maxFileBytes) throw new LimitError(`Arquivo grande demais: ${name}`);
    total += content.byteLength;
    if (total > limits.maxTotalBytes) throw new LimitError('Conteúdo descompactado excede o limite');
    files.set(rel, Buffer.from(content));
  }
  return files;
}

/** Retorna os arquivos sob `prefix/`, com o prefixo removido. */
export function subtree(files: FileMap, prefix: string): FileMap {
  if (!prefix) return new Map(files);
  const out: FileMap = new Map();
  const p = prefix.endsWith('/') ? prefix : `${prefix}/`;
  for (const [k, v] of files) if (k.startsWith(p)) out.set(k.slice(p.length), v);
  return out;
}
