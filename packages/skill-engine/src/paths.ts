import path from 'node:path';

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

export class UnsafePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafePathError';
  }
}

/**
 * Normaliza um caminho relativo vindo de fonte não confiável (ZIP, repositório, editor).
 * Rejeita caminhos absolutos, letras de unidade, `..`, bytes nulos e nomes reservados do Windows.
 * Retorna sempre separadores POSIX.
 */
export function normalizeRelPath(input: string): string {
  if (typeof input !== 'string' || input.length === 0) throw new UnsafePathError('Caminho vazio');
  if (input.length > 400) throw new UnsafePathError('Caminho longo demais');
  if (input.includes('\0')) throw new UnsafePathError('Caminho contém byte nulo');
  const unified = input.replace(/\\/g, '/');
  if (unified.startsWith('/') || /^[a-zA-Z]:/.test(unified) || unified.startsWith('//')) {
    throw new UnsafePathError(`Caminho absoluto não permitido: ${input}`);
  }
  const parts: string[] = [];
  for (const raw of unified.split('/')) {
    if (raw === '' || raw === '.') continue;
    if (raw === '..') throw new UnsafePathError(`Travessia de diretório não permitida: ${input}`);
    if (WINDOWS_RESERVED.test(raw)) throw new UnsafePathError(`Nome reservado do sistema: ${raw}`);
    if (/[<>:"|?*\x00-\x1f]/.test(raw)) throw new UnsafePathError(`Caractere inválido em: ${raw}`);
    if (raw.endsWith(' ') || raw.endsWith('.')) throw new UnsafePathError(`Nome inválido: ${raw}`);
    parts.push(raw);
  }
  if (parts.length === 0) throw new UnsafePathError('Caminho vazio');
  return parts.join('/');
}

/** Junta `rel` a `base` garantindo que o resultado permaneça dentro de `base`. */
export function safeJoin(base: string, rel: string): string {
  const normalized = normalizeRelPath(rel);
  const root = path.resolve(base);
  const target = path.resolve(root, ...normalized.split('/'));
  const relative = path.relative(root, target);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new UnsafePathError(`Caminho fora do diretório permitido: ${rel}`);
  }
  return target;
}

/** Verifica se `child` está dentro de `parent` (ou é igual). */
export function isInside(parent: string, child: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
