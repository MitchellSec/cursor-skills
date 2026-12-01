import fs from 'node:fs';
import path from 'node:path';
import type { FileEntry } from '@cursor/shared';
import { sha256, type FileMap } from '@cursor/skill-engine';

/** Armazenamento endereçado por conteúdo: arquivos idênticos são gravados uma única vez. */
export class BlobStore {
  constructor(private root: string) {}

  private pathFor(hash: string): string {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Hash inválido');
    return path.join(this.root, hash.slice(0, 2), hash);
  }

  put(data: Buffer): string {
    const hash = sha256(data);
    const p = this.pathFor(hash);
    if (!fs.existsSync(p)) {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      const tmp = `${p}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, data);
      fs.renameSync(tmp, p);
    }
    return hash;
  }

  get(hash: string): Buffer {
    return fs.readFileSync(this.pathFor(hash));
  }

  has(hash: string): boolean {
    return fs.existsSync(this.pathFor(hash));
  }

  putAll(files: FileMap): FileEntry[] {
    return [...files.entries()]
      .map(([p, b]) => ({ path: p, hash: this.put(b), size: b.byteLength }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  load(manifest: FileEntry[]): FileMap {
    return new Map(manifest.map((f) => [f.path, this.get(f.hash)]));
  }

  /** Remove blobs que nenhum manifesto referencia mais. */
  gc(referenced: Set<string>): number {
    let removed = 0;
    if (!fs.existsSync(this.root)) return 0;
    for (const dir of fs.readdirSync(this.root)) {
      const sub = path.join(this.root, dir);
      if (!fs.statSync(sub).isDirectory()) continue;
      for (const f of fs.readdirSync(sub)) {
        if (!referenced.has(f)) {
          fs.rmSync(path.join(sub, f), { force: true });
          removed++;
        }
      }
    }
    return removed;
  }
}
