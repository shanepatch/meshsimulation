import { linkId, type DirectedLink, type MeshNetwork } from './types';

/**
 * Routing (SPEC §6.6) over pairs usable in both directions (§6.2).
 * - airtime: minimise Σ 1/c over the hops in the flow's direction (expected transmission time);
 * - min-hop: fewest hops, ties broken by airtime (for comparison).
 * With c = the 95 % planning rate, no usable link has outage above 5 %, so the spec's outage penalty never
 * applies (agreed 16 Dec 2026).
 *
 * `use` selects the edges (§6.9): 'mesh' = radio links only (the default, and the pre-M4d behaviour);
 * 'any' = radio links and satellite/internet backhaul edges; 'requireBackhaul' = the best route that
 * includes at least one backhaul edge. Backhaul edges are weighted 1/c like radio links.
 */
export type RouteMetric = 'airtime' | 'minHop';
export type RouteUse = 'mesh' | 'any' | 'requireBackhaul';

export interface Route {
  nodes: string[];
  links: DirectedLink[];
}

function neighbours(net: MeshNetwork, u: string, withBackhaul: boolean): DirectedLink[] {
  const out: DirectedLink[] = [];
  for (const v of net.nodes) {
    if (v === u) continue;
    const f = net.links.get(linkId(u, v));
    if (f && net.links.has(linkId(v, u))) out.push(f);
  }
  if (withBackhaul && net.backhaul)
    for (const e of net.backhaul.edges.values()) if (e.tx === u && net.backhaul.edges.has(`${e.rx}~>${e.tx}`)) out.push(e);
  return out;
}

export function route(net: MeshNetwork, src: string, dst: string, metric: RouteMetric = 'airtime', use: RouteUse = 'mesh'): Route | null {
  if (src === dst) return use === 'requireBackhaul' ? null : { nodes: [src], links: [] };
  const need = use === 'requireBackhaul';
  const withBackhaul = use !== 'mesh';
  // State = node + whether a backhaul edge has been used (only matters for 'requireBackhaul').
  const key = (v: string, b: boolean) => `${v}\u0000${need && b ? 1 : 0}`;
  type St = { v: string; b: boolean; c: [number, number] };
  const best = new Map<string, St>([[key(src, false), { v: src, b: false, c: [0, 0] }]]);
  const prev = new Map<string, { k: string; l: DirectedLink }>();
  const done = new Set<string>();
  const less = (a: [number, number], b: [number, number]) => a[0] < b[0] - 1e-15 || (Math.abs(a[0] - b[0]) <= 1e-15 && a[1] < b[1]);
  for (;;) {
    let uk: string | null = null;
    for (const [k, s] of best) if (!done.has(k) && (uk === null || less(s.c, best.get(uk)!.c))) uk = k;
    if (uk === null) return null;
    const u = best.get(uk)!;
    if (u.v === dst && (!need || u.b)) break;
    done.add(uk);
    for (const l of neighbours(net, u.v, withBackhaul)) {
      const b = u.b || l.kind === 'backhaul';
      const k = key(l.rx, b);
      if (done.has(k)) continue;
      const t = 1 / l.capacityBps;
      const c: [number, number] = metric === 'airtime' ? [u.c[0] + t, u.c[1] + 1] : [u.c[0] + 1, u.c[1] + t];
      const old = best.get(k);
      if (!old || less(c, old.c)) {
        best.set(k, { v: l.rx, b, c });
        prev.set(k, { k: uk, l });
      }
    }
  }
  const links: DirectedLink[] = [];
  let k = key(dst, need);
  while (prev.has(k)) {
    const p = prev.get(k)!;
    links.unshift(p.l);
    k = p.k;
  }
  // With 'requireBackhaul' the best walk could pass a node twice (out to a satellite terminal and back);
  // such a walk is not a usable route, so report none rather than a looped path.
  const nodes = [src, ...links.map((l) => l.rx)];
  if (new Set(nodes).size !== nodes.length) return null;
  return { nodes, links };
}
