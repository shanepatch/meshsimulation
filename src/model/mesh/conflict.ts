import type { DirectedLink, MeshNetwork } from './types';

/**
 * Protocol interference model (SPEC §6.3): link a→b conflicts with c→d if they share a node, or c is heard
 * at b, or a is heard at d (two-sided, RTS/CTS-style).
 */
export function conflicts(net: MeshNetwork, l1: DirectedLink, l2: DirectedLink): boolean {
  if (l1.id === l2.id) return false;
  const n1 = [l1.tx, l1.rx];
  if (n1.includes(l2.tx) || n1.includes(l2.rx)) return true;
  return net.hears(l2.tx, l1.rx) || net.hears(l1.tx, l2.rx);
}

/** Maximal cliques of the conflict graph over the given links (Bron–Kerbosch with pivoting). */
export function maximalCliques(net: MeshNetwork, links: readonly DirectedLink[]): DirectedLink[][] {
  const n = links.length;
  const adj: Set<number>[] = links.map(() => new Set());
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      if (conflicts(net, links[i]!, links[j]!)) {
        adj[i]!.add(j);
        adj[j]!.add(i);
      }
  const out: number[][] = [];
  const bk = (r: number[], p: Set<number>, x: Set<number>) => {
    if (p.size === 0 && x.size === 0) {
      out.push(r);
      return;
    }
    // Pivot: the vertex of P ∪ X with most neighbours in P.
    let pivot = -1;
    let best = -1;
    for (const u of [...p, ...x]) {
      let c = 0;
      for (const v of p) if (adj[u]!.has(v)) c++;
      if (c > best) {
        best = c;
        pivot = u;
      }
    }
    for (const v of [...p]) {
      if (pivot >= 0 && adj[pivot]!.has(v)) continue;
      const nv = adj[v]!;
      bk(
        [...r, v],
        new Set([...p].filter((w) => nv.has(w))),
        new Set([...x].filter((w) => nv.has(w))),
      );
      p.delete(v);
      x.add(v);
    }
  };
  bk([], new Set(links.map((_, i) => i)), new Set());
  return out.map((c) => c.sort((a, b) => a - b).map((i) => links[i]!));
}
