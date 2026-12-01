/** Fila simples com limite de concorrência e cancelamento por AbortController. */
export interface QueueTask<T> {
  id: string;
  run: (signal: AbortSignal) => Promise<T>;
}

export class TaskQueue {
  private pending: { task: QueueTask<unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = [];
  private running = new Map<string, AbortController>();
  private onIdle: (() => void) | null = null;

  constructor(public concurrency = 1) {}

  get size(): number {
    return this.pending.length + this.running.size;
  }

  /** Chamado quando a fila esvazia (usado para descarregar o modelo). */
  setIdleHandler(fn: () => void): void {
    this.onIdle = fn;
  }

  push<T>(task: QueueTask<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.pending.push({ task: task as QueueTask<unknown>, resolve: resolve as (v: unknown) => void, reject });
      this.drain();
    });
  }

  cancel(id: string): boolean {
    const idx = this.pending.findIndex((p) => p.task.id === id);
    if (idx >= 0) {
      const [item] = this.pending.splice(idx, 1);
      item?.reject(new DOMException('Cancelado', 'AbortError'));
      return true;
    }
    const ctrl = this.running.get(id);
    if (ctrl) {
      ctrl.abort();
      return true;
    }
    return false;
  }

  cancelAll(): void {
    for (const p of this.pending.splice(0)) p.reject(new DOMException('Cancelado', 'AbortError'));
    for (const c of this.running.values()) c.abort();
  }

  private drain(): void {
    while (this.running.size < this.concurrency && this.pending.length) {
      const item = this.pending.shift()!;
      const ctrl = new AbortController();
      this.running.set(item.task.id, ctrl);
      item.task
        .run(ctrl.signal)
        .then(item.resolve, item.reject)
        .finally(() => {
          this.running.delete(item.task.id);
          if (this.size === 0) this.onIdle?.();
          this.drain();
        });
    }
  }
}
