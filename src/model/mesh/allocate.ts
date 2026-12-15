import { collisionDomain, eta, usableAirtime } from './airtime';
import { maximalCliques } from './conflict';
import { route, type Route, type RouteMetric } from './routing';
import type { DirectedLink, Flow, MacParams, MeshNetwork } from './types';

/**
 * Allocation and results (SPEC §6.7), with the interpretation agreed with Shane on 16 Dec 2026:
 * - strict priority by each flow's priority number (default C2 1, relay status 2, video 3; editable, and an
 *   assumption: MeshUltra's policy is not public);
 * - within a class, max-min fair in the scale factor α of each flow's demand, by progressive filling,
 *   with every flow served at most up to its demand (α ≤ 1);
 * - reported separately: the C2 margin (the largest common α the C2 flows could reach in the airtime left by
 *   any classes served before them; alone when C2 is first) and every flow's achievable rate in the airtime
 *   left by the classes above it (α uncapped).
 * Clique constraints: Σ_{l∈Q} f_l / c_l ≤ s·η(N_Q), N_Q = collision domain of Q incl. idle nodes.
 */

export interface Clique {
  links: DirectedLink[];
  /** Nodes counted in N (collision domain incl. idle nodes). */
  domainSize: number;
  eta: number;
  /** s·η(N): usable airtime fraction. */
  capacity: number;
  /** Airtime used by the allocation. */
  used: number;
}

export interface FlowResult {
  flow: Flow;
  route: Route | null;
  minHopRoute: Route | null;
  deliveredBps: number;
  /** Delivered ≥ demand (for C2 also see `c2MarginMet`). */
  demandMet: boolean;
  /** Rate reachable in the airtime left by higher-priority classes (α uncapped, shared fairly within its class). */
  achievableBps: number;
  hops: number;
  /** Slowest link on the route. */
  bottleneckLink: DirectedLink | null;
  /** Index into `cliques` of the most-loaded clique on the route. */
  bottleneckClique: number | null;
  /** Σ delivered / c over the route (fraction of time). */
  airtime: number;
  latencyS: number;
}

export interface NodeResult {
  id: string;
  /** Fraction of time transmitting. */
  txAirtime: number;
  /** Fraction of time hearing other nodes' transmissions. */
  busyHearing: number;
  /** Flows this node relays (neither source nor destination). */
  relays: string[];
}

export interface Allocation {
  flows: FlowResult[];
  nodes: NodeResult[];
  cliques: Clique[];
  /** Largest common scale the C2 flows could reach (∞ with no routed C2 flows). */
  c2Margin: number;
  /** Load per directed link (bit/s). */
  linkLoadBps: Map<string, number>;
}

const EPS = 1e-12;

/** Progressive filling of one class; `cap` caps α (1 = up to demand, ∞ = achievable). Mutates `residual`. */
function fill(flows: { f: Flow; links: DirectedLink[] }[], cliques: Clique[], residual: number[], cap: number): Map<string, number> {
  const alpha = new Map<string, number>();
  // a[q][i] = Σ_{l ∈ route_i ∩ Q} d_i / c_l: airtime per unit α.
  const coeff = cliques.map((c) => {
    const ids = new Set(c.links.map((l) => l.id));
    return flows.map(({ f, links }) => links.reduce((s, l) => s + (ids.has(l.id) ? f.demandBps / l.capacityBps : 0), 0));
  });
  const active = new Set(flows.map((_, i) => i).filter((i) => flows[i]!.links.length > 0 && flows[i]!.f.demandBps > 0));
  for (const x of flows) alpha.set(x.f.id, 0);
  // Same-node flows (src = dst) need no airtime.
  flows.forEach((x, i) => {
    if (x.links.length === 0 && x.f.src === x.f.dst) {
      alpha.set(x.f.id, Math.min(cap, 1));
      active.delete(i);
    }
  });
  let level = 0;
  while (active.size > 0) {
    let step = cap - level;
    for (let q = 0; q < cliques.length; q++) {
      let slope = 0;
      for (const i of active) slope += coeff[q]![i]!;
      if (slope > EPS) step = Math.min(step, residual[q]! / slope);
    }
    if (!Number.isFinite(step)) break; // no constraint binds and no cap: unbounded (cannot happen with links)
    step = Math.max(step, 0);
    for (let q = 0; q < cliques.length; q++) {
      let slope = 0;
      for (const i of active) slope += coeff[q]![i]!;
      residual[q] = residual[q]! - step * slope;
    }
    level += step;
    for (const i of active) alpha.set(flows[i]!.f.id, level);
    if (level >= cap - EPS) break;
    // Freeze flows crossing a saturated clique.
    for (let q = 0; q < cliques.length; q++)
      if (residual[q]! <= EPS * Math.max(1, cliques[q]!.capacity))
        for (const i of [...active]) if (coeff[q]![i]! > 0) active.delete(i);
  }
  return alpha;
}

export function allocate(net: MeshNetwork, flowsIn: readonly Flow[], p: MacParams, metric: RouteMetric = 'airtime'): Allocation {
  const routed = flowsIn.map((f) => ({ f, r: route(net, f.src, f.dst, metric), mh: route(net, f.src, f.dst, 'minHop') }));
  const activeLinks = new Map<string, DirectedLink>();
  for (const { r } of routed) for (const l of r?.links ?? []) activeLinks.set(l.id, l);

  const cliques: Clique[] = maximalCliques(net, [...activeLinks.values()]).map((links) => {
    const dom = collisionDomain(net, links.flatMap((l) => [l.tx, l.rx]));
    return { links, domainSize: dom.size, eta: eta(dom.size, p), capacity: usableAirtime(dom.size, p), used: 0 };
  });

  const priorities = [...new Set(routed.map((x) => x.f.priority))].sort((a, b) => a - b);
  const byClass = (pr: number) => routed.filter((x) => x.f.priority === pr).map((x) => ({ f: x.f, links: x.r?.links ?? [] }));
  const residual = cliques.map((c) => c.capacity);
  const delivered = new Map<string, number>();
  const achievable = new Map<string, number>();
  let c2Margin = Infinity;

  for (const pr of priorities) {
    const cls = byClass(pr);
    const a = fill(cls, cliques, [...residual], Infinity);
    for (const x of cls) achievable.set(x.f.id, (a.get(x.f.id) ?? 0) * x.f.demandBps);
    const c2 = cls.filter((x) => x.f.isC2);
    if (c2.length) {
      const ac2 = fill(c2, cliques, [...residual], Infinity);
      for (const x of c2) if (x.links.length > 0) c2Margin = Math.min(c2Margin, ac2.get(x.f.id)!);
    }
    const served = fill(cls, cliques, residual, 1);
    for (const x of cls) delivered.set(x.f.id, (served.get(x.f.id) ?? 0) * x.f.demandBps);
  }

  const load = new Map<string, number>();
  for (const { f, r } of routed) for (const l of r?.links ?? []) load.set(l.id, (load.get(l.id) ?? 0) + delivered.get(f.id)!);
  for (const c of cliques) c.used = c.links.reduce((s, l) => s + (load.get(l.id) ?? 0) / l.capacityBps, 0);

  const flows: FlowResult[] = routed.map(({ f, r, mh }) => {
    const d = delivered.get(f.id) ?? 0;
    const links = r?.links ?? [];
    let bl: DirectedLink | null = null;
    for (const l of links) if (!bl || l.capacityBps < bl.capacityBps) bl = l;
    let bc: number | null = null;
    let latency = r ? 0 : Infinity;
    for (const l of links) {
      // Busiest clique containing l: its utilisation of usable airtime drives queueing at this hop.
      let rho = 0;
      cliques.forEach((c, q) => {
        if (!c.links.some((x) => x.id === l.id)) return;
        const u = c.used / c.capacity;
        if (u > rho) rho = u;
        if (bc === null || u > cliques[bc]!.used / cliques[bc]!.capacity) bc = q;
      });
      const s = (8 * f.packetBytes) / l.capacityBps; // serialisation
      const w = rho < 1 - 1e-9 ? (rho * s) / (2 * (1 - rho)) : Infinity; // M/D/1 mean wait
      latency += p.slotDelayS + s + w;
    }
    return {
      flow: f,
      route: r,
      minHopRoute: mh,
      deliveredBps: d,
      demandMet: r !== null && d >= f.demandBps * (1 - 1e-9),
      achievableBps: achievable.get(f.id) ?? 0,
      hops: links.length,
      bottleneckLink: bl,
      bottleneckClique: bc,
      airtime: links.reduce((s, l) => s + d / l.capacityBps, 0),
      latencyS: latency,
    };
  });

  const nodes: NodeResult[] = net.nodes.map((id) => {
    let tx = 0;
    let heard = 0;
    for (const l of activeLinks.values()) {
      const t = (load.get(l.id) ?? 0) / l.capacityBps;
      if (l.tx === id) tx += t;
      else if (net.hears(l.tx, id)) heard += t;
    }
    const relays = routed.filter(({ r }) => r && r.nodes.slice(1, -1).includes(id)).map(({ f }) => f.id);
    return { id, txAirtime: tx, busyHearing: heard, relays };
  });

  return { flows, nodes, cliques, c2Margin, linkLoadBps: load };
}
