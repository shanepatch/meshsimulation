import { describe, expect, it } from 'vitest';
import meshPreset from '../../../public/data/presets/mesh.json';
import { allocate } from './allocate';
import { eta, usableAirtime } from './airtime';
import { conflicts, maximalCliques } from './conflict';
import { route } from './routing';
import { linkId, type DirectedLink, type Flow, type MacParams, type MeshNetwork } from './types';

/**
 * SPEC §6.8 analytical cases. Every expected value is worked by hand below, with
 * η0 = 0.80, δ = 0.01/node, floor 0.1, scheduling factor s = 0.85 (mesh.json, all assumed).
 */
const P: MacParams = {
  eta0: meshPreset.mac.eta0.value,
  deltaPerNode: meshPreset.mac.deltaPerNode.value,
  etaFloor: meshPreset.mac.etaFloor.value,
  schedulingFactor: meshPreset.mac.schedulingFactor.value,
  slotDelayS: meshPreset.mac.slotDelayS.value,
};
const MB = 1e6;

/** Network from bidirectional edges [a, b, c_ab, c_ba?] and a hearing rule. */
function net(nodes: string[], edges: [string, string, number, number?][], hears: (t: string, r: string) => boolean): MeshNetwork {
  const links = new Map<string, DirectedLink>();
  for (const [a, b, c, cb] of edges) {
    links.set(linkId(a, b), { id: linkId(a, b), tx: a, rx: b, capacityBps: c });
    links.set(linkId(b, a), { id: linkId(b, a), tx: b, rx: a, capacityBps: cb ?? c });
  }
  return { nodes, links, hears: (t, r) => t !== r && hears(t, r) };
}
const allHear = () => true;
const video = (id: string, src: string, dst: string, demand = 10 * MB): Flow => ({ id, src, dst, demandBps: demand, priority: 3, packetBytes: 1316 });
const chain = (k: number) => Array.from({ length: k + 1 }, (_, i) => `n${i}`);
const chainEdges = (caps: number[]): [string, string, number][] => caps.map((c, i) => [`n${i}`, `n${i + 1}`, c]);

describe('η(N) and usable airtime', () => {
  it('η(N) = 0.80 − 0.01·N, floored at 0.1; usable = 0.85·η', () => {
    expect(eta(2, P)).toBeCloseTo(0.78, 12);
    expect(eta(12, P)).toBeCloseTo(0.68, 12);
    expect(eta(100, P)).toBe(0.1);
    expect(usableAirtime(2, P)).toBeCloseTo(0.663, 12);
  });
});

describe('SPEC §6.8 analytical cases', () => {
  it('single hop: c·s·η(2) = 1 Mbit/s × 0.85 × 0.78 = 663 kbit/s', () => {
    const a = allocate(net(['a', 'b'], [['a', 'b', MB]], allHear), [video('v', 'a', 'b')], P);
    expect(a.flows[0]!.deliveredBps).toBeCloseTo(663_000, 3);
  });

  it('equal chain, k = 3, one collision domain: c·s·η(4)/k = 1e6 × 0.85 × 0.76 / 3 = 215,333 bit/s', () => {
    const n = chain(3);
    const a = allocate(net(n, chainEdges([MB, MB, MB]), allHear), [video('v', 'n0', 'n3')], P);
    expect(a.cliques).toHaveLength(1);
    expect(a.cliques[0]!.domainSize).toBe(4);
    expect(a.flows[0]!.deliveredBps).toBeCloseTo(215_333.333, 2);
    expect(a.flows[0]!.hops).toBe(3);
  });

  it('unequal chain 1, 2, 4 Mbit/s: s·η(4)/Σ(1/c) = 0.646 / 1.75e-6 = 369,143 bit/s; slowest hop is the bottleneck link', () => {
    const n = chain(3);
    const a = allocate(net(n, chainEdges([MB, 2 * MB, 4 * MB]), allHear), [video('v', 'n0', 'n3')], P);
    expect(a.flows[0]!.deliveredBps).toBeCloseTo(369_142.857, 2);
    expect(a.flows[0]!.bottleneckLink!.id).toBe('n0>n1');
  });

  it('long chain with spatial reuse (10 hops, nodes hear only neighbours): cliques of 3, c·s·η(6)/3 = 209,667 bit/s', () => {
    // Link i conflicts with i±1 and i±2 (shared node, or the two-sided rule), so the maximal cliques are
    // the 8 runs of 3 consecutive links. An interior run spans 4 nodes and is heard by 2 more: N = 6.
    const n = chain(10);
    const nb = (t: string, r: string) => Math.abs(Number(t.slice(1)) - Number(r.slice(1))) <= 1;
    const g = net(n, chainEdges(Array(10).fill(MB)), nb);
    const a = allocate(g, [video('v', 'n0', 'n10')], P);
    expect(a.cliques).toHaveLength(8);
    expect(Math.max(...a.cliques.map((c) => c.links.length))).toBe(3);
    expect(Math.max(...a.cliques.map((c) => c.domainSize))).toBe(6);
    expect(a.flows[0]!.deliveredBps).toBeCloseTo((MB * 0.85 * 0.74) / 3, 2);
    // Without reuse (everyone hears everyone) the same chain carries only c·s·η(11)/10 = 58,650 bit/s.
    const b = allocate(net(n, chainEdges(Array(10).fill(MB)), allHear), [video('v', 'n0', 'n10')], P);
    expect(b.flows[0]!.deliveredBps).toBeCloseTo((MB * 0.85 * 0.69) / 10, 2);
  });

  it('two flows sharing a relay: 4 links in one clique, each flow s·η(5)·c/4 = 159,375 bit/s', () => {
    const g = net(['a', 'b', 'c', 'd', 'r'], [['a', 'r', MB], ['r', 'b', MB], ['c', 'r', MB], ['r', 'd', MB]], allHear);
    const a = allocate(g, [video('v1', 'a', 'b'), video('v2', 'c', 'd')], P);
    for (const f of a.flows) expect(f.deliveredBps).toBeCloseTo(159_375, 2);
    expect(a.nodes.find((x) => x.id === 'r')!.relays.sort()).toEqual(['v1', 'v2']);
    expect(a.nodes.find((x) => x.id === 'r')!.txAirtime).toBeCloseTo(2 * 0.159375, 9);
  });

  it('idle nodes cost airtime: single hop with 10 idle nodes in range: c·s·η(12) = 578,000 bit/s; out of range: no effect', () => {
    const idle = Array.from({ length: 10 }, (_, i) => `i${i}`);
    const inRange = allocate(net(['a', 'b', ...idle], [['a', 'b', MB]], allHear), [video('v', 'a', 'b')], P);
    expect(inRange.flows[0]!.deliveredBps).toBeCloseTo(578_000, 3);
    const far = (t: string, r: string) => !t.startsWith('i') && !r.startsWith('i');
    const outOfRange = allocate(net(['a', 'b', ...idle], [['a', 'b', MB]], far), [video('v', 'a', 'b')], P);
    expect(outOfRange.flows[0]!.deliveredBps).toBeCloseTo(663_000, 3);
  });
});

describe('priority, margins and routing', () => {
  const c2up: Flow = { id: 'up', src: 'a', dst: 'b', demandBps: 20_000, priority: 1, isC2: true, packetBytes: 64 };
  const c2dn: Flow = { id: 'dn', src: 'b', dst: 'a', demandBps: 50_000, priority: 1, isC2: true, packetBytes: 128 };

  it('C2 is served first; video gets the rest; C2 margin = 0.663 / 0.07 = 9.47×', () => {
    const a = allocate(net(['a', 'b'], [['a', 'b', MB]], allHear), [c2up, c2dn, video('v', 'b', 'a', 2 * MB)], P);
    expect(a.flows[0]!.demandMet && a.flows[1]!.demandMet).toBe(true);
    expect(a.c2Margin).toBeCloseTo(0.663 / 0.07, 9);
    // Video: airtime left 0.663 − 0.07 = 0.593 at 1 Mbit/s.
    expect(a.flows[2]!.deliveredBps).toBeCloseTo(593_000, 3);
    expect(a.flows[2]!.achievableBps).toBeCloseTo(593_000, 3);
    expect(a.flows[2]!.demandMet).toBe(false);
  });

  it('priorities are data: putting video first starves C2 instead', () => {
    const a = allocate(net(['a', 'b'], [['a', 'b', MB]], allHear), [c2up, c2dn, { ...video('v', 'b', 'a', 2 * MB), priority: 0 }], P);
    expect(a.flows[2]!.deliveredBps).toBeCloseTo(663_000, 3);
    expect(a.flows[0]!.deliveredBps).toBeCloseTo(0, 6);
    expect(a.c2Margin).toBeCloseTo(0, 9);
  });

  it('within a class the common scale α of each demand is shared (SPEC §6.7): α = 0.663 / 2.1 = 0.3157', () => {
    const g = net(['a', 'b'], [['a', 'b', MB]], allHear);
    const a = allocate(g, [video('small', 'a', 'b', 100_000), video('big', 'a', 'b', 2 * MB)], P);
    const alpha = 0.663 / 2.1;
    expect(a.flows[0]!.deliveredBps).toBeCloseTo(alpha * 100_000, 3);
    expect(a.flows[1]!.deliveredBps).toBeCloseTo(alpha * 2 * MB, 3);
  });

  it('max-min: a flow that reaches its full demand frees airtime for the others in its class', () => {
    // a→b small (0.1 Mbit/s demand) on its own clique; c→d and e→f share a slow clique with nothing else.
    const g = net(['a', 'b', 'c', 'd'], [['a', 'b', MB], ['c', 'd', MB]], () => false);
    const a = allocate(g, [video('small', 'a', 'b', 100_000), video('big', 'c', 'd', 2 * MB)], P);
    expect(a.flows[0]!.deliveredBps).toBeCloseTo(100_000, 3); // its clique has room: served in full
    expect(a.flows[1]!.deliveredBps).toBeCloseTo(663_000, 3); // its own clique saturates
  });

  it('airtime routing avoids a slow direct hop; min-hop takes it', () => {
    const g = net(['a', 'b', 'r'], [['a', 'b', 0.1 * MB], ['a', 'r', MB], ['r', 'b', MB]], allHear);
    expect(route(g, 'a', 'b', 'airtime')!.nodes).toEqual(['a', 'r', 'b']);
    expect(route(g, 'a', 'b', 'minHop')!.nodes).toEqual(['a', 'b']);
  });

  it('routing needs both directions usable', () => {
    const links = new Map<string, DirectedLink>([[linkId('a', 'b'), { id: 'a>b', tx: 'a', rx: 'b', capacityBps: MB }]]);
    expect(route({ nodes: ['a', 'b'], links, hears: allHear }, 'a', 'b')).toBeNull();
  });

  it('latency: slot + serialisation + M/D/1 wait (single hop, one class)', () => {
    const a = allocate(net(['a', 'b'], [['a', 'b', MB]], allHear), [c2up], P);
    const s = (64 * 8) / MB; // 512 µs
    const rho = 0.02 / 0.663; // clique airtime used / usable
    expect(a.flows[0]!.latencyS).toBeCloseTo(0.01 + s + (rho * s) / (2 * (1 - rho)), 12);
  });

  it('latency with strict priority: C2 does not queue behind saturating video (non-preemptive M/G/1, Cobham)', () => {
    // 1 Mbit/s hop, usable airtime 0.663. C2 50k delivered; video fills the rest: 663k − 50k = 613k.
    const c2: Flow = { id: 'c2', src: 'a', dst: 'b', demandBps: 50_000, priority: 1, isC2: true, packetBytes: 128 };
    const a = allocate(net(['a', 'b'], [['a', 'b', MB]], allHear), [c2, video('v', 'a', 'b')], P);
    expect(a.flows[1]!.deliveredBps).toBeCloseTo(613_000, 6);
    const uC2 = 0.05 / 0.663;
    const uV = 0.613 / 0.663; // σ ≤ video = 1: video waits without bound
    const sC2 = (128 * 8) / MB;
    const sV = (1316 * 8) / MB;
    const w0 = (uC2 * sC2 + uV * sV) / 2; // residual service of the packet in progress
    expect(a.flows[0]!.latencyS).toBeCloseTo(0.01 + sC2 + w0 / (1 * (1 - uC2)), 12);
    expect(a.flows[1]!.latencyS).toBe(Infinity);
  });

  it('a C2 flow with no route gives a C2 margin of 0, not ∞ (v1.8), and no empty clique is reported', () => {
    const a = allocate(net(['a', 'b'], [], allHear), [c2up], P);
    expect(a.flows[0]!.route).toBeNull();
    expect(a.c2Margin).toBe(0);
    expect(a.cliques).toHaveLength(0);
  });

  it('two-sided conflict rule', () => {
    const g = net(['a', 'b', 'c', 'd'], [['a', 'b', MB], ['c', 'd', MB]], (t, r) => t === 'c' && r === 'b');
    const ab = g.links.get('a>b')!;
    const cd = g.links.get('c>d')!;
    expect(conflicts(g, ab, cd)).toBe(true); // c heard at b
    const g2 = net(['a', 'b', 'c', 'd'], [['a', 'b', MB], ['c', 'd', MB]], () => false);
    expect(conflicts(g2, ab, g2.links.get('c>d')!)).toBe(false);
    expect(maximalCliques(g2, [ab, g2.links.get('c>d')!])).toHaveLength(2);
  });
});
