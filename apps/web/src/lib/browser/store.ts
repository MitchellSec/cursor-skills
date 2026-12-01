/*
 * Armazenamento do modo navegador (IndexedDB).
 * - "kv": biblioteca (metadados, versões, associações), atividade, histórico e configurações.
 * - "blobs": conteúdo dos arquivos, endereçado por SHA-256 (cada conteúdo é gravado uma vez).
 * Os dados ficam só neste navegador, neste computador.
 */
const DB_NAME = 'cursor-skills';
const VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Não foi possível abrir o armazenamento do navegador'));
  });
  return dbPromise;
}

function run<T>(store: 'kv' | 'blobs', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export const kv = {
  get: <T>(key: string) => run<T | undefined>('kv', 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>),
  set: (key: string, value: unknown) => run('kv', 'readwrite', (s) => s.put(value, key)),
};

export const blobs = {
  get: (hash: string) => run<Uint8Array | undefined>('blobs', 'readonly', (s) => s.get(hash) as IDBRequest<Uint8Array | undefined>),
  has: async (hash: string) => (await run<number>('blobs', 'readonly', (s) => s.count(hash))) > 0,
  put: (hash: string, data: Uint8Array) => run('blobs', 'readwrite', (s) => s.put(data, hash)),
  count: () => run<number>('blobs', 'readonly', (s) => s.count()),
};

/** Pede ao navegador para não apagar os dados quando faltar espaço. */
export async function persistStorage(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
