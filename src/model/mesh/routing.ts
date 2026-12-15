import { linkId, type DirectedLink, type MeshNetwork } from './types';

/**
 * Routing (SPEC §6.6) over pairs usable in both directions (§6.2).
 * - airtime: minimise Σ 1/c over the hops in the flow's direction (expected transmission time);
 * - min-hop: fewest hops, ties broken by airtime (for comparison).
 * With c = the 95 % planning rate, no usable link has outage above 5 %, so the spec's outage penalty never
 * applies (agreed 16 Dec 2026).
 */
export type RouteMetric = 'airtime' | 'minHop';

export interface Route {
  nodes: string[];
  links: DirectedLink[];
}

function neighbours(net: MeshNetwork, u: string): DirectedLink[] {
  const out: DirectedLink[] = [];
  for (const v of net.nodes) {
    if (v === u) continue;
    const f = net.links.get(linkId(u, v));
    if (f && net.links.has(linkId(v, u))) out.push(f);
  }
  return out;
}

export function route(net: MeshNetwork, src: string, dst: string, metric: RouteMetric = 'airtime'): Route | null {
  if (src === dst) return { nodes: [src], links: [] };
  // Lexicographic cost: [primary, secondary]. airtime: [Σ1/c, hops]; minHop: [hops, Σ1/c].
  const cost = new Map<string, [number, number]>([[src, [0, 0]]]);
  const prev = new Map<string, DirectedLink>();
  const done = new Set<string>();
  const less = (a: [number, number], b: [number, number]) => a[0] < b[0] - 1e-15 || (Math.abs(a[0] - b[0]) <= 1e-15 && a[1] < b[1]);
  for (;;) {
    let u: string | null = null;
    for (const [k, c] of cost) if (!done.has(k) && (u === null || less(c, cost.get(u)!))) u = k;
    if (u === null) return null;
    if (u === dst) break;
    done.add(u);
    const cu = cost.get(u)!;
    for (const l of neighbours(net, u)) {
      if (done.has(l.rx)) continue;
      const t = 1 / l.capacityBps;
      const c: [number, number] = metric === 'airtime' ? [cu[0] + t, cu[1] + 1] : [cu[0] + 1, cu[1] + t];
      const old = cost.get(l.rx);
      if (!old || less(c, old)) {
        cost.set(l.rx, c);
        prev.set(l.rx, l);
      }
    }
  }
  const links: DirectedLink[] = [];
  for (let v = dst; v !== src; ) {
    const l = prev.get(v)!;
    links.unshift(l);
    v = l.tx;
  }
  return { nodes: [src, ...links.map((l) => l.rx)], links };
}
