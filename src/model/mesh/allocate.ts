import { collisionDomain, eta, usableAirtime } from './airtime';
import { maximalCliques } from './conflict';
import { route, type Route, type RouteMetric, type RouteUse } from './routing';
import type { BackhaulEdge, DirectedLink, Flow, MacParams, MeshNetwork } from './types';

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
 *
 * Satellite / internet backhaul (§6.9, M4d): backhaul edges use no airtime; each resource r (a terminal's
 * up or down rate) adds Σ_{e uses r} f_e ≤ C_r. Satellite policy (C2 flows only; other flows use the mesh
 * when it has a route, else backhaul):
 * - meshPreferred (default): C2 on the mesh when its mesh route meets the requirement (C2 margin ≥ factor
 *   and round trip ≤ limit), else over a route that includes backhaul;
 * - satPreferred: C2 over a backhaul route when one exists, else the mesh;
 * - both: redundant C2, one copy on each, each carrying the full demand (both loads counted).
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

export interface BackhaulResourceResult {
  id: string;
  capacityBps: number;
  loadBps: number;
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
  /** Σ delivered / c over the mesh hops of the route (fraction of time). */
  airtime: number;
  /** One-way latency (s). */
  latencyS: number;
  /** Route includes a satellite / internet backhaul edge. */
  viaBackhaul: boolean;
  /** Product of backhaul availabilities on the route (1 for mesh-only: mesh capacity is already the 95 % rate). */
  availability: number;
  /** For the redundant copy of a C2 flow under the 'both' policy: the id of the flow it duplicates. */
  redundantOf?: string;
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
  backhaulResources: BackhaulResourceResult[];
  /** Largest common scale the C2 flows could reach: 0 if any C2 flow has no route, ∞ with no C2 flows.
   * With redundant copies, a flow counts its better copy. */
  c2Margin: number;
  /** Load per directed link (bit/s), mesh links and backhaul edges. */
  linkLoadBps: Map<string, number>;
}

export type SatPolicy = 'meshPreferred' | 'satPreferred' | 'both';

export interface AllocateOptions {
  metric?: RouteMetric;
  satPolicy?: SatPolicy;
  /** Requirement used by 'meshPreferred' to decide whether C2 stays on the mesh. */
  c2MarginFactor?: number;
  c2RoundTripLimitS?: number;
}

const EPS = 1e-12;

/** A linear airtime/capacity constraint: Σ_l w_l · f_l ≤ capacity. */
interface Constraint {
  w: Map<string, number>;
  capacity: number;
}

/** Progressive filling of one class; `cap` caps α (1 = up to demand, ∞ = achievable). Mutates `residual`. */
function fill(flows: { f: Flow; links: DirectedLink[] }[], cons: Constraint[], residual: number[], cap: number): Map<string, number> {
  const alpha = new Map<string, number>();
  // a[q][i] = Σ_{l ∈ route_i} w_q,l · d_i: constraint usage per unit α.
  const coeff = cons.map((c) => flows.map(({ f, links }) => links.reduce((s, l) => s + (c.w.get(l.id) ?? 0) * f.demandBps, 0)));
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
    for (let q = 0; q < cons.length; q++) {
      let slope = 0;
      for (const i of active) slope += coeff[q]![i]!;
      if (slope > EPS) step = Math.min(step, residual[q]! / slope);
    }
    if (!Number.isFinite(step)) {
      // Nothing binds and no cap: only unlimited (terrestrial) backhaul on these routes.
      for (const i of active) alpha.set(flows[i]!.f.id, Infinity);
      break;
    }
    step = Math.max(step, 0);
    for (let q = 0; q < cons.length; q++) {
      let slope = 0;
      for (const i of active) slope += coeff[q]![i]!;
      residual[q] = residual[q]! - step * slope;
    }
    level += step;
    for (const i of active) alpha.set(flows[i]!.f.id, level);
    if (level >= cap - EPS) break;
    // Freeze flows crossing a saturated constraint.
    for (let q = 0; q < cons.length; q++)
      if (residual[q]! <= EPS * Math.max(1, cons[q]!.capacity))
        for (const i of [...active]) if (coeff[q]![i]! > 0) active.delete(i);
  }
  return alpha;
}

interface Plan {
  f: Flow;
  r: Route | null;
  mh: Route | null;
  redundantOf?: string;
}

const isBackhaul = (l: DirectedLink): l is BackhaulEdge => l.kind === 'backhaul';
const hasBackhaul = (r: Route | null) => !!r && r.links.some(isBackhaul);

/**
 * C2 round trip per C2 flow (s): its own one-way latency plus that of a C2 flow between the same two nodes
 * in the opposite direction (command up, telemetry down); twice its own when there is none.
 */
export function c2RoundTrips(flows: readonly FlowResult[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const x of flows) {
    if (!x.flow.isC2) continue;
    const back = flows.filter((y) => y.flow.isC2 && y.flow.src === x.flow.dst && y.flow.dst === x.flow.src && !!y.redundantOf === !!x.redundantOf);
    const r = back.length ? x.latencyS + Math.min(...back.map((y) => y.latencyS)) : 2 * x.latencyS;
    out.set(x.flow.id, r);
  }
  return out;
}

function run(net: MeshNetwork, plans: Plan[], p: MacParams): Allocation {
  const activeLinks = new Map<string, DirectedLink>();
  const activeBackhaul = new Map<string, BackhaulEdge>();
  for (const { r } of plans) for (const l of r?.links ?? []) (isBackhaul(l) ? activeBackhaul : activeLinks).set(l.id, l as BackhaulEdge);

  const cliques: Clique[] = maximalCliques(net, [...activeLinks.values()]).filter((links) => links.length > 0).map((links) => {
    const dom = collisionDomain(net, links.flatMap((l) => [l.tx, l.rx]));
    return { links, domainSize: dom.size, eta: eta(dom.size, p), capacity: usableAirtime(dom.size, p), used: 0 };
  });
  const resIds = [...new Set([...activeBackhaul.values()].flatMap((e) => e.resources))].filter((id) => net.backhaul?.resources.has(id));
  const cons: Constraint[] = [
    ...cliques.map((c) => ({ w: new Map(c.links.map((l) => [l.id, 1 / l.capacityBps])), capacity: c.capacity })),
    ...resIds.map((id) => {
      const capBps = net.backhaul!.resources.get(id)!;
      const w = new Map<string, number>();
      for (const e of activeBackhaul.values()) if (e.resources.includes(id)) w.set(e.id, 1 / capBps);
      return { w, capacity: 1 };
    }),
  ];

  const priorities = [...new Set(plans.map((x) => x.f.priority))].sort((a, b) => a - b);
  const byClass = (pr: number) => plans.filter((x) => x.f.priority === pr).map((x) => ({ f: x.f, links: x.r?.links ?? [] }));
  const residual = cons.map((c) => c.capacity);
  const delivered = new Map<string, number>();
  const achievable = new Map<string, number>();
  const c2Alpha = new Map<string, number>();

  for (const pr of priorities) {
    const cls = byClass(pr);
    const a = fill(cls, cons, [...residual], Infinity);
    for (const x of cls) achievable.set(x.f.id, (a.get(x.f.id) ?? 0) * x.f.demandBps);
    const c2 = cls.filter((x) => x.f.isC2);
    if (c2.length) {
      const ac2 = fill(c2, cons, [...residual], Infinity);
      for (const x of c2) if (x.links.length > 0) c2Alpha.set(x.f.id, ac2.get(x.f.id)!);
    }
    const served = fill(cls, cons, residual, 1);
    for (const x of cls) delivered.set(x.f.id, (served.get(x.f.id) ?? 0) * x.f.demandBps);
  }
  // C2 margin: per original flow, the better of its copies; then the minimum over flows.
  const perFlow = new Map<string, number>();
  for (const x of plans) {
    // A C2 flow with no route can reach nothing: the margin is 0, not ignored.
    const al = x.f.isC2 && x.f.src !== x.f.dst && !x.r ? 0 : c2Alpha.get(x.f.id);
    if (al === undefined) continue;
    const k = x.redundantOf ?? x.f.id;
    perFlow.set(k, Math.max(perFlow.get(k) ?? 0, al));
  }
  const c2Margin = perFlow.size ? Math.min(...perFlow.values()) : Infinity;

  const load = new Map<string, number>();
  for (const { f, r } of plans) for (const l of r?.links ?? []) load.set(l.id, (load.get(l.id) ?? 0) + delivered.get(f.id)!);
  for (const c of cliques) c.used = c.links.reduce((s, l) => s + (load.get(l.id) ?? 0) / l.capacityBps, 0);
  const resLoad = new Map(resIds.map((id) => [id, [...activeBackhaul.values()].filter((e) => e.resources.includes(id)).reduce((s, e) => s + (load.get(e.id) ?? 0), 0)]));
  const backhaulResources = resIds.map((id) => ({ id, capacityBps: net.backhaul!.resources.get(id)!, loadBps: resLoad.get(id)! }));

  // Non-preemptive priority M/G/1 (Cobham) with deterministic service, per constraint q:
  //   W_k = W0 / ((1 − σ_<k)(1 − σ_≤k)),  W0 = Σ_i u_i·s_i / 2,
  // u_i = flow i's share of q's capacity, s_i its serialisation time on its link in q, σ the summed shares
  // of the classes served before (or with) class k. With one class this is the M/D/1 wait ρ·S/(2(1−ρ)).
  const share = cons.map((c) => {
    const rows: { pr: number; u: number; us: number }[] = [];
    for (const { f, r } of plans) {
      const d = delivered.get(f.id) ?? 0;
      for (const l of r?.links ?? []) {
        const wl = c.w.get(l.id);
        if (wl === undefined) continue;
        const u = (wl * d) / c.capacity;
        rows.push({ pr: f.priority, u, us: (u * 8 * f.packetBytes) / l.capacityBps });
      }
    }
    return rows;
  });
  const waitS = (q: number, pr: number): number => {
    const rows = share[q]!;
    const w0 = rows.reduce((a, x) => a + x.us, 0) / 2;
    const before = rows.filter((x) => x.pr < pr).reduce((a, x) => a + x.u, 0);
    const upTo = rows.filter((x) => x.pr <= pr).reduce((a, x) => a + x.u, 0);
    return upTo < 1 - 1e-9 ? w0 / ((1 - before) * (1 - upTo)) : Infinity;
  };

  const flows: FlowResult[] = plans.map(({ f, r, mh, redundantOf }) => {
    const d = delivered.get(f.id) ?? 0;
    const links = r?.links ?? [];
    let bl: DirectedLink | null = null;
    for (const l of links) if (!bl || l.capacityBps < bl.capacityBps) bl = l;
    let bc: number | null = null;
    let latency = r ? 0 : Infinity;
    let availability = r ? 1 : 0;
    for (const l of links) {
      const s = (8 * f.packetBytes) / l.capacityBps; // serialisation
      // Queueing: the worst wait over the constraints (cliques or backhaul resources) containing this hop.
      let w = 0;
      cons.forEach((_, q) => {
        if (cons[q]!.w.has(l.id)) w = Math.max(w, waitS(q, f.priority));
      });
      if (isBackhaul(l)) {
        latency += l.latencyS + s + w;
        availability *= l.availability;
        continue;
      }
      cliques.forEach((c, q) => {
        if (!c.links.some((x) => x.id === l.id)) return;
        if (bc === null || c.used / c.capacity > cliques[bc]!.used / cliques[bc]!.capacity) bc = q;
      });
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
      airtime: links.reduce((s, l) => s + (isBackhaul(l) ? 0 : d / l.capacityBps), 0),
      latencyS: latency,
      viaBackhaul: hasBackhaul(r),
      availability,
      ...(redundantOf !== undefined ? { redundantOf } : {}),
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
    const relays = plans.filter(({ r }) => r && r.nodes.slice(1, -1).includes(id)).map(({ f }) => f.id);
    return { id, txAirtime: tx, busyHearing: heard, relays };
  });

  return { flows, nodes, cliques, backhaulResources, c2Margin, linkLoadBps: load };
}

export function allocate(net: MeshNetwork, flowsIn: readonly Flow[], p: MacParams, options: RouteMetric | AllocateOptions = {}): Allocation {
  const o: AllocateOptions = typeof options === 'string' ? { metric: options } : options;
  const metric = o.metric ?? 'airtime';
  const policy = o.satPolicy ?? 'meshPreferred';
  const sat = !!net.backhaul && net.backhaul.edges.size > 0;
  const mk = (f: Flow, use: RouteUse, redundantOf?: string): Plan => {
    const r = route(net, f.src, f.dst, metric, use);
    const mhUse: RouteUse = hasBackhaul(r) ? 'requireBackhaul' : 'mesh';
    return { f, r, mh: r ? route(net, f.src, f.dst, 'minHop', mhUse) : null, ...(redundantOf !== undefined ? { redundantOf } : {}) };
  };
  /** Mesh route if there is one, else any route (with backhaul). */
  const meshFirst = (f: Flow): Plan => {
    const m = mk(f, 'mesh');
    return m.r || !sat ? m : mk(f, 'any');
  };

  if (!sat) return run(net, flowsIn.map((f) => mk(f, 'mesh')), p);

  if (policy === 'satPreferred')
    return run(net, flowsIn.map((f) => {
      if (!f.isC2) return meshFirst(f);
      const b = mk(f, 'requireBackhaul');
      return b.r ? b : mk(f, 'mesh');
    }), p);

  if (policy === 'both') {
    const plans: Plan[] = [];
    for (const f of flowsIn) {
      if (!f.isC2) {
        plans.push(meshFirst(f));
        continue;
      }
      const m = mk(f, 'mesh');
      const b = mk({ ...f, id: `${f.id}@backhaul` }, 'requireBackhaul', f.id);
      if (m.r && b.r) plans.push(m, b);
      else if (b.r) plans.push({ f, r: b.r, mh: b.mh });
      else plans.push(m);
    }
    return run(net, plans, p);
  }

  // meshPreferred: allocate with C2 on the mesh, then move C2 flows whose mesh route fails the requirement.
  const plans = flowsIn.map(meshFirst);
  const first = run(net, plans, p);
  const factor = o.c2MarginFactor ?? 0;
  const rttLimit = o.c2RoundTripLimitS ?? Infinity;
  const rtt = c2RoundTrips(first.flows);
  let moved = false;
  const next = plans.map((x, i) => {
    const fr = first.flows[i]!;
    if (!x.f.isC2 || !x.r || hasBackhaul(x.r)) return x;
    const margin = x.f.demandBps > 0 ? fr.achievableBps / x.f.demandBps : Infinity;
    if (margin >= factor - 1e-9 && (rtt.get(x.f.id) ?? 0) <= rttLimit) return x;
    const b = mk(x.f, 'requireBackhaul');
    if (!b.r) return x;
    moved = true;
    return b;
  });
  return moved ? run(net, next, p) : first;
}
