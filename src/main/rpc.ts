import { Worker, parentPort } from 'node:worker_threads';

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

/** Request/response over a worker thread. A crashed worker fails its open calls and is replaced on next use. */
export class WorkerClient {
  private worker: Worker | null = null;
  private pending = new Map<number, Pending>();
  private seq = 0;
  constructor(private file: string, private onEvent?: (e: any) => void) {}

  get load() { return this.pending.size; }

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(this.file);
    const fail = (e: Error) => {
      if (this.worker !== w) return;
      this.worker = null;
      for (const p of this.pending.values()) p.reject(e);
      this.pending.clear();
    };
    w.on('message', (m: any) => {
      if (m.event) return this.onEvent?.(m.event);
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error)); else p.resolve(m.result);
    });
    w.on('error', (e) => fail(e as Error));
    w.on('exit', (code) => fail(new Error(`Worker stopped (${code})`)));
    return (this.worker = w);
  }

  call<T>(method: string, ...args: any[]): Promise<T> {
    const w = this.ensure();
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      w.postMessage({ id, method, args });
    });
  }

  stop() { const w = this.worker; this.worker = null; this.pending.clear(); return w?.terminate(); }
}

export function serve(methods: Record<string, (...a: any[]) => any>) {
  parentPort!.on('message', async ({ id, method, args }) => {
    try {
      const result = await methods[method](...args);
      parentPort!.postMessage({ id, result });
    } catch (e: any) {
      parentPort!.postMessage({ id, error: String(e?.message ?? e) });
    }
  });
}
export const emit = (event: any) => parentPort!.postMessage({ event });
