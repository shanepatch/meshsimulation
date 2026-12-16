import type { Request, Response, SelfTestResult } from '../worker/protocol';

type Kinds = { selfTest: SelfTestResult };
type Payload<K extends keyof Kinds> = Omit<Extract<Request, { kind: K }>, 'id' | 'kind'>;

/** Promise wrapper around the model worker. */
export function createModelClient() {
  const worker = new Worker(new URL('../worker/model.worker.ts', import.meta.url), { type: 'module' });
  let next = 1;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  worker.onmessage = (e: MessageEvent<Response>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.ok) p.resolve(e.data.result);
    else p.reject(new Error(e.data.error));
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'Model worker failed'));
    pending.clear();
  };
  return {
    call<K extends keyof Kinds>(kind: K, payload = {} as Payload<K>): Promise<Kinds[K]> {
      const id = next++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
        worker.postMessage({ id, kind, ...payload } as Request);
      });
    },
  };
}
export type ModelClient = ReturnType<typeof createModelClient>;
