import type { Request, Response, Results } from '../worker/protocol';

type Kinds = Results;
type Payload<K extends keyof Kinds> = Omit<Extract<Request, { kind: K }>, 'id' | 'kind'>;

/** Promise wrapper around a model worker. `stop()` terminates it (rejecting pending calls) and starts afresh. */
export function createModelClient() {
  let worker: Worker;
  let next = 1;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; progress?: (f: number) => void }>();
  const failAll = (msg: string) => {
    for (const p of pending.values()) p.reject(new Error(msg));
    pending.clear();
  };
  const start = () => {
    worker = new Worker(new URL('../worker/model.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<Response>) => {
      const d = e.data;
      const p = pending.get(d.id);
      if (!p) return;
      if ('progress' in d) {
        p.progress?.(d.progress);
        return;
      }
      pending.delete(d.id);
      if (d.ok) p.resolve(d.result);
      else p.reject(new Error(d.error));
    };
    worker.onerror = (e) => failAll(e.message || 'Model worker failed');
  };
  start();
  return {
    call<K extends keyof Kinds>(kind: K, payload = {} as Payload<K>, onProgress?: (f: number) => void): Promise<Kinds[K]> {
      const id = next++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject, ...(onProgress ? { progress: onProgress } : {}) });
        worker.postMessage({ id, kind, ...payload } as Request);
      });
    },
    /** Terminate whatever is running (pending calls reject with "Stopped") and start a fresh worker. */
    stop() {
      worker.terminate();
      failAll('Stopped');
      start();
    },
    get busy() {
      return pending.size > 0;
    },
  };
}
export type ModelClient = ReturnType<typeof createModelClient>;
