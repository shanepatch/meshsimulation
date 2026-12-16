import highsLoader from 'highs';
import { beforeAll, describe, expect, it } from 'vitest';
import meshPreset from '../../../public/data/presets/mesh.json';
import { allocate } from './allocate';
import { idealAllocate, type LpSolver } from './ideal';
import { linkId, type DirectedLink, type Flow, type MacParams, type MeshNetwork } from './types';

const P: MacParams = {
  eta0: meshPreset.mac.eta0.value,
  deltaPerNode: meshPreset.mac.deltaPerNode.value,
  etaFloor: meshPreset.mac.etaFloor.value,
  schedulingFactor: meshPreset.mac.schedulingFactor.value,
  slotDelayS: meshPreset.mac.slotDelayS.value,
};
const MB = 1e6;
let solver: LpSolver;
beforeAll(async () => {
  solver = (await highsLoader()) as unknown as LpSolver;
});

function net(nodes: string[], edges: [string, string, number][], hears: (t: string, r: string) => boolean): MeshNetwork {
  const links = new Map<string, DirectedLink>();
  for (const [a, b, c] of edges) {
    links.set(linkId(a, b), { id: linkId(a, b), tx: a, rx: b, capacityBps: c });
    links.set(linkId(b, a), { id: linkId(b, a), tx: b, rx: a, capacityBps: c });
  }
  return { nodes, links, hears: (t, r) => t !== r && hears(t, r) };
}
const video = (id: string, src: string, dst: string, demand = 10 * MB): Flow => ({ id, src, dst, demandBps: demand, priority: 3, packetBytes: 1316 });
const chain = (k: number) => Array.from({ length: k + 1 }, (_, i) => `n${i}`);
const chainEdges = (caps: number[]): [string, string, number][] => caps.map((c, i) => [`n${i}`, `n${i + 1}`, c]);

describe('ideal LP matches the analytical chain results (§6.8)', () => {
  it('equal chain, one domain: s·η(4)·c/3', () => {
    const r = idealAllocate(net(chain(3), chainEdges([MB, MB, MB]), () => true), [video('v', 'n0', 'n3')], P, solver);
    expect(r.flows[0]!.servedBps).toBeCloseTo((0.85 * 0.76 * MB) / 3, 0);
  });

  it('unequal chain 1, 2, 4 Mbit/s: s·η(4)/Σ(1/c)', () => {
    const r = idealAllocate(net(chain(3), chainEdges([MB, 2 * MB, 4 * MB]), () => true), [video('v', 'n0', 'n3')], P, solver);
    expect(r.flows[0]!.servedBps).toBeCloseTo((0.85 * 0.76) / 1.75e-6, 0);
  });

  it('long chain with spatial reuse: s·η(6)·c/3', () => {
    const nb = (t: string, r: string) => Math.abs(Number(t.slice(1)) - Number(r.slice(1))) <= 1;
    const r = idealAllocate(net(chain(10), chainEdges(Array(10).fill(MB)), nb), [video('v', 'n0', 'n10')], P, solver);
    expect(r.flows[0]!.servedBps).toBeCloseTo((0.85 * 0.74 * MB) / 3, 0);
  });
});

describe('ideal LP beats single-path routing when paths can share the load', () => {
  // s → t over two 2-hop paths via u and via w; only linked nodes hear each other, so the two paths only
  // conflict where they share s or t. Every clique's domain is all 4 nodes: usable airtime 0.85·0.76 = 0.646.
  // Single path: both hops of one path share u, so 2x/c ≤ 0.646 ⇒ x = 0.323 Mbit/s.
  // Split: x on top, y on bottom; cliques {s>u, s>w}: (x + y)/c ≤ 0.646 and {s>u, u>t}: 2x/c ≤ 0.646 ⇒ x + y = 0.646 Mbit/s.
  const edges: [string, string, number][] = [
    ['s', 'u', MB],
    ['u', 't', MB],
    ['s', 'w', MB],
    ['w', 't', MB],
  ];
  const linked = new Set(edges.flatMap(([a, b]) => [`${a}${b}`, `${b}${a}`]));
  const g = net(['s', 'u', 'w', 't'], edges, (a, b) => linked.has(`${a}${b}`));

  it('single path 323 kbit/s, ideal 646 kbit/s', () => {
    expect(allocate(g, [video('v', 's', 't')], P).flows[0]!.deliveredBps).toBeCloseTo(323_000, 3);
    const r = idealAllocate(g, [video('v', 's', 't')], P, solver);
    expect(r.flows[0]!.servedBps).toBeCloseTo(646_000, 0);
    expect(r.linkLoadBps.get('s>u')! + r.linkLoadBps.get('s>w')!).toBeCloseTo(646_000, 0);
  });

  it('priorities: C2 first with its ideal margin, video fills the rest', () => {
    const c2: Flow = { id: 'c2', src: 's', dst: 't', demandBps: 50_000, priority: 1, isC2: true, packetBytes: 128 };
    const r = idealAllocate(g, [c2, video('v', 's', 't', 2 * MB)], P, solver);
    expect(r.c2Margin).toBeCloseTo(646_000 / 50_000, 4);
    expect(r.flows[0]!.servedBps).toBeCloseTo(50_000, 0);
    expect(r.flows[1]!.servedBps).toBeCloseTo(596_000, 0);
  });

  it('an unroutable flow is served 0 without starving its class', () => {
    const r = idealAllocate(g, [video('v', 's', 't', 0.1 * MB), video('x', 's', 'nowhere', MB)], P, solver);
    expect(r.flows[0]!.servedBps).toBeCloseTo(100_000, 0);
    expect(r.flows[1]!.routable).toBe(false);
    expect(r.flows[1]!.servedBps).toBe(0);
  });

  it('a C2 flow with no route gives an ideal C2 margin of 0 (v1.8)', () => {
    const g: MeshNetwork = { nodes: ['s', 't'], links: new Map(), hears: () => true };
    const c2: Flow = { id: 'c2', src: 's', dst: 't', demandBps: 50_000, priority: 1, isC2: true, packetBytes: 128 };
    expect(idealAllocate(g, [c2], P, solver).c2Margin).toBe(0);
  });
});
