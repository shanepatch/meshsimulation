import { collisionDomain, eta, usableAirtime } from './airtime';
import { maximalCliques } from './conflict';
import { route } from './routing';
import type { BackhaulEdge, DirectedLink, Flow, MacParams, MeshNetwork } from './types';

/**
 * "Ideal" mode (SPEC §6.6): multi-commodity flow linear programme under the clique constraints, letting
 * flows split across paths. It gives the theoretical best for comparison with single-path routing.
 *
 * Formulation, one LP per priority class (lowest number first, strict priority as in `allocate`):
 *   maximise t
 *   for each flow f of the class and node v:  Σ_out x_f,l − Σ_in x_f,l = t·d_f (src), −t·d_f (dst), 0 else
 *   for each flow g of a higher class:         the same with its served rate fixed
 *   for each maximal clique Q of the conflict graph of ALL usable links:  Σ_f Σ_{l∈Q} x_f,l / c_l ≤ s·η(N_Q)
 *   x ≥ 0, t ≥ 0
 * t* is the class's common scale: achievable = t*·d, served = min(t*, 1)·d, and for C2 flows t* is the
 * ideal C2 margin. Only the common level is maximised (the first step of max-min fairness), which is what
 * the comparison needs. Flows with no route are left out (served 0) rather than forcing t = 0.
 * Rates are scaled to Mbit/s inside the LP for numerical conditioning.
 *
 * Satellite / internet backhaul edges (§6.9) are extra variables with no airtime; each backhaul resource r
 * adds Σ_f Σ_{e uses r} x_f,e ≤ C_r. The ideal mode applies no satellite policy: it may use any mix of mesh
 * and backhaul, which is the theoretical best the comparison needs.
 *
 * The solver is injected (HiGHS compiled to WebAssembly in the app and tests), so this module stays
 * environment-neutral.
 */
export interface LpSolution {
  Status: string;
  ObjectiveValue: number;
  Columns: Record<string, { Primal: number }>;
}
export interface LpSolver {
  solve(problem: string): LpSolution;
}

export interface IdealFlowResult {
  flow: Flow;
  routable: boolean;
  servedBps: number;
  achievableBps: number;
}

export interface IdealResult {
  flows: IdealFlowResult[];
  /** Ideal C2 margin: min t* over classes containing C2 flows (0 if a C2 flow has no route, ∞ if none). */
  c2Margin: number;
  /** Total load per directed link (bit/s), all classes at their served rates. */
  linkLoadBps: Map<string, number>;
  cliqueCount: number;
}

const MBPS = 1e6;
const T_MAX = 1e6;
const num = (x: number) => (Number.isInteger(x) ? String(x) : x.toPrecision(15));

/** Pairs usable in both directions (§6.2). */
function usableLinks(net: MeshNetwork): DirectedLink[] {
  return [...net.links.values()].filter((l) => net.links.has(`${l.rx}>${l.tx}`));
}

function backhaulEdges(net: MeshNetwork): BackhaulEdge[] {
  const e = net.backhaul?.edges;
  return e ? [...e.values()].filter((x) => e.has(`${x.rx}~>${x.tx}`)) : [];
}

export function idealAllocate(net: MeshNetwork, flowsIn: readonly Flow[], p: MacParams, solver: LpSolver): IdealResult {
  const meshLinks = usableLinks(net);
  const bh = backhaulEdges(net);
  const links: DirectedLink[] = [...meshLinks, ...bh];
  const resources = [...(net.backhaul?.resources ?? new Map<string, number>())].filter(([id]) => bh.some((e) => e.resources.includes(id)));
  const resourceRows = (nFlows: number) => {
    const ids = new Map(links.map((l, li) => [l.id, li]));
    return resources.map(([id, cap], ri) => {
      const terms: string[] = [];
      for (const e of bh) if (e.resources.includes(id)) for (let fi = 0; fi < nFlows; fi++) terms.push(`+ x${fi}_${ids.get(e.id)!}`);
      return ` r${ri}: ${terms.join(' ')} <= ${num(cap / MBPS)}`;
    });
  };
  const cliques = maximalCliques(net, meshLinks).map((ls) => {
    const n = collisionDomain(net, ls.flatMap((l) => [l.tx, l.rx])).size;
    return { links: ls, cap: usableAirtime(n, p), eta: eta(n, p) };
  });
  const flows = flowsIn.map((f) => ({ f, routable: f.src !== f.dst && route(net, f.src, f.dst, 'airtime', 'any') !== null }));
  const served = new Map<string, number>();
  const achievable = new Map<string, number>();
  let c2Margin = Infinity;

  const priorities = [...new Set(flows.map((x) => x.f.priority))].sort((a, b) => a - b);
  for (const pr of priorities) {
    const cls = flows.filter((x) => x.f.priority === pr && x.routable && x.f.demandBps > 0);
    // A C2 flow with no route at all gives an ideal margin of 0.
    if (flows.some((x) => x.f.priority === pr && x.f.isC2 && !x.routable && x.f.src !== x.f.dst)) c2Margin = 0;
    if (cls.length === 0) {
      for (const x of flows) if (x.f.priority === pr) served.set(x.f.id, 0), achievable.set(x.f.id, 0);
      continue;
    }
    const fixed = flows.filter((x) => x.f.priority < pr && x.routable && (served.get(x.f.id) ?? 0) > 0);
    const all = [...cls.map((x) => ({ f: x.f, free: true })), ...fixed.map((x) => ({ f: x.f, free: false }))];
    const v = (fi: number, li: number) => `x${fi}_${li}`;
    const rows: string[] = [];
    all.forEach(({ f, free }, fi) => {
      for (const node of net.nodes) {
        const terms: string[] = [];
        links.forEach((l, li) => {
          if (l.tx === node) terms.push(`+ ${v(fi, li)}`);
          if (l.rx === node) terms.push(`- ${v(fi, li)}`);
        });
        const sign = node === f.src ? 1 : node === f.dst ? -1 : 0;
        if (terms.length === 0 && sign === 0) continue;
        if (free) {
          const k = num((-sign * f.demandBps) / MBPS);
          rows.push(` f${fi}_${node.replace(/\W/g, '_')}: ${terms.join(' ')}${sign ? ` ${k.startsWith('-') ? '- ' + k.slice(1) : '+ ' + k} t` : ''} = 0`);
        } else {
          rows.push(` f${fi}_${node.replace(/\W/g, '_')}: ${terms.join(' ')} = ${num((sign * served.get(f.id)!) / MBPS)}`);
        }
      }
    });
    cliques.forEach((q, qi) => {
      const ids = new Map(links.map((l, li) => [l.id, li]));
      const terms: string[] = [];
      for (const l of q.links) all.forEach((_, fi) => terms.push(`+ ${num(MBPS / l.capacityBps)} ${v(fi, ids.get(l.id)!)}`));
      rows.push(` q${qi}: ${terms.join(' ')} <= ${num(q.cap)}`);
    });
    rows.push(...resourceRows(all.length));
    // t is bounded so a flow over unlimited (terrestrial) backhaul alone stays finite; t at the bound = ∞.
    const lp = `Maximize\n obj: t\nSubject To\n${rows.join('\n')}\nBounds\n t <= ${T_MAX}\nEnd\n`;
    const sol = solver.solve(lp);
    if (sol.Status !== 'Optimal') throw new Error(`Ideal LP for priority ${pr}: ${sol.Status}`);
    const tRaw = sol.Columns.t?.Primal ?? 0;
    const t = tRaw >= T_MAX * (1 - 1e-9) ? Infinity : tRaw;
    for (const x of flows.filter((y) => y.f.priority === pr)) {
      const ok = x.routable && x.f.demandBps > 0;
      achievable.set(x.f.id, ok ? t * x.f.demandBps : 0);
      served.set(x.f.id, ok ? Math.min(t, 1) * x.f.demandBps : 0);
    }
    if (cls.some((x) => x.f.isC2)) c2Margin = Math.min(c2Margin, t);
  }

  // Link loads at the served rates: one final LP with every class fixed.
  const load = new Map<string, number>();
  const fixedAll = flows.filter((x) => x.routable && (served.get(x.f.id) ?? 0) > 0);
  if (fixedAll.length) {
    const rows: string[] = [];
    const v = (fi: number, li: number) => `x${fi}_${li}`;
    fixedAll.forEach(({ f }, fi) => {
      for (const node of net.nodes) {
        const terms: string[] = [];
        links.forEach((l, li) => {
          if (l.tx === node) terms.push(`+ ${v(fi, li)}`);
          if (l.rx === node) terms.push(`- ${v(fi, li)}`);
        });
        if (!terms.length) continue;
        const sign = node === f.src ? 1 : node === f.dst ? -1 : 0;
        rows.push(` f${fi}_${node.replace(/\W/g, '_')}: ${terms.join(' ')} = ${num((sign * served.get(f.id)!) / MBPS)}`);
      }
    });
    const ids = new Map(links.map((l, li) => [l.id, li]));
    const airtime: string[] = [];
    cliques.forEach((q, qi) => {
      const terms: string[] = [];
      for (const l of q.links) fixedAll.forEach((_, fi) => terms.push(`+ ${num(MBPS / l.capacityBps)} ${v(fi, ids.get(l.id)!)}`));
      rows.push(` q${qi}: ${terms.join(' ')} <= ${num(q.cap)}`);
    });
    rows.push(...resourceRows(fixedAll.length));
    // Minimise total airtime so the reported loads carry no needless detours.
    links.forEach((l, li) => fixedAll.forEach((_, fi) => airtime.push(`+ ${num(MBPS / l.capacityBps)} ${v(fi, li)}`)));
    const sol = solver.solve(`Minimize\n obj: ${airtime.join(' ')}\nSubject To\n${rows.join('\n')}\nEnd\n`);
    if (sol.Status === 'Optimal')
      links.forEach((l, li) => {
        let s = 0;
        fixedAll.forEach((_, fi) => (s += sol.Columns[v(fi, li)]?.Primal ?? 0));
        if (s > 1e-12) load.set(l.id, s * MBPS);
      });
  }

  return {
    flows: flows.map(({ f, routable }) => ({ flow: f, routable, servedBps: served.get(f.id) ?? 0, achievableBps: achievable.get(f.id) ?? 0 })),
    c2Margin,
    linkLoadBps: load,
    cliqueCount: cliques.length,
  };
}
