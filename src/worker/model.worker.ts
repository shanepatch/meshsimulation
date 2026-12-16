/// <reference lib="webworker" />
import highsLoader from 'highs';
import wasmUrl from 'highs/runtime?url';
import { mesh, mission, scenario } from '../model';
import type { Request, Response, SelfTestResult } from './protocol';

/** Model worker: runs every analysis off the UI thread. HiGHS is loaded once, from the bundled wasm. */
let solver: Promise<mesh.LpSolver> | null = null;
const getSolver = () => (solver ??= highsLoader({ locateFile: () => wasmUrl }) as unknown as Promise<mesh.LpSolver>);

async function selfTest(): Promise<SelfTestResult> {
  const t0 = performance.now();
  const s = await getSolver();
  const links = new Map<string, mesh.DirectedLink>([
    ['a>b', { id: 'a>b', tx: 'a', rx: 'b', capacityBps: 1e6 }],
    ['b>a', { id: 'b>a', tx: 'b', rx: 'a', capacityBps: 1e6 }],
  ]);
  const net: mesh.MeshNetwork = { nodes: ['a', 'b'], links, hears: (t, r) => t !== r };
  const flows: mesh.Flow[] = [
    { id: 'up', src: 'a', dst: 'b', demandBps: 20e3, priority: 1, isC2: true, packetBytes: 64 },
    { id: 'down', src: 'b', dst: 'a', demandBps: 50e3, priority: 1, isC2: true, packetBytes: 128 },
  ];
  const r = mesh.idealAllocate(net, flows, { eta0: 0.8, deltaPerNode: 0.01, etaFloor: 0.1, schedulingFactor: 0.85, slotDelayS: 0.01 }, s);
  return { highs: true, idealC2Margin: r.c2Margin, ms: performance.now() - t0 };
}

/** Progress messages, at most every 1 % (the worker runs synchronously; stopping terminates it). */
const progress = (id: number) => {
  let last = -1;
  return (f: number) => {
    if (f - last < 0.01 && f < 1) return;
    last = f;
    (self as unknown as Worker).postMessage({ id, progress: f } satisfies Response);
  };
};

self.onmessage = async (e: MessageEvent<Request>) => {
  const req = e.data;
  let res: Response;
  try {
    switch (req.kind) {
      case 'selfTest':
        res = { id: req.id, ok: true, result: await selfTest() };
        break;
      case 'analyse':
        res = { id: req.id, ok: true, result: mission.analyseAt(req.scenario, req.lib, req.timeS, req.scenario.ideal ? await getSolver() : undefined) };
        break;
      case 'run':
        res = { id: req.id, ok: true, result: mission.runMission(req.scenario, req.lib, { ...(req.stepS ? { stepS: req.stepS } : {}), onProgress: progress(req.id) }) };
        break;
      case 'sweep':
        res = { id: req.id, ok: true, result: mission.runSweep(req.scenario, req.lib, req.x, req.y, { ...(req.stepS ? { stepS: req.stepS } : {}), onProgress: progress(req.id) }) };
        break;
      case 'profile':
        res = { id: req.id, ok: true, result: scenario.routeProfile(req.scenario, req.lib, req.movingId, req.start, req.end) };
        break;
    }
  } catch (err) {
    res = { id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  (self as unknown as Worker).postMessage(res!);
};
