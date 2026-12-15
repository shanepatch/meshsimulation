import type { MacParams, MeshNetwork } from './types';

/**
 * Airtime model (SPEC §6.4): within a clique Q of the conflict graph, Σ f_l / c_l ≤ s · η(N),
 * η(N) = max(η0 − N·δ, floor), s the scheduling-inefficiency factor (0.85).
 */
export function eta(n: number, p: MacParams): number {
  return Math.max(p.eta0 - n * p.deltaPerNode, p.etaFloor);
}

export function usableAirtime(n: number, p: MacParams): number {
  return p.schedulingFactor * eta(n, p);
}

/**
 * N for a clique (agreed 16 Dec 2026): every node within hearing range of the clique's nodes, in either
 * direction, including idle nodes that carry no traffic, plus the clique's own nodes.
 */
export function collisionDomain(net: MeshNetwork, cliqueNodes: Iterable<string>): Set<string> {
  const core = new Set(cliqueNodes);
  const out = new Set(core);
  for (const v of net.nodes) {
    if (out.has(v)) continue;
    for (const u of core)
      if (net.hears(u, v) || net.hears(v, u)) {
        out.add(v);
        break;
      }
  }
  return out;
}
