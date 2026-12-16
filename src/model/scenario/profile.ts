import { linkRecord } from '../links/linkRecord';
import type { LinkSettings } from '../links/types';
import { usableAirtime } from '../mesh/airtime';
import type { MacParams } from '../mesh/types';
import { destination, gdist, initialBearing, type LatLon } from '../propagation/geo';
import { resolveSea } from '../sea/seaState';
import { toMeshNode } from './analyse';
import type { Library } from './library';
import type { Scenario } from './types';

/**
 * Chart data (SPEC §9), computed in the model so the UI only draws:
 * - `routeProfile`: received power and the 95 % PHY rate between a moving node (the logistics UAV) and each
 *   other node, along a straight (great-circle) leg at the moving node's height;
 * - `etaCurve`: usable airtime s·η(N) against the number of nodes in the collision domain, and the
 *   resulting single-hop throughput at a given link rate.
 */
export interface ProfileSeries {
  nodeId: string;
  meanPrDbm: number[];
  p5PrDbm: number[];
  /** Weaker direction's 95 % planning rate (bit/s). */
  rate95Bps: number[];
}
export interface RouteProfile {
  movingId: string;
  start: LatLon;
  end: LatLon;
  /** Distance along the leg (m). */
  alongM: number[];
  series: ProfileSeries[];
}

export function routeProfile(s: Scenario, lib: Pick<Library, 'modes' | 'numerology'>, movingId: string, start: LatLon, end: LatLon, samples = 101): RouteProfile {
  const sea = resolveSea({ seaState: s.env.seaState });
  const moving = s.nodes.find((n) => n.id === movingId);
  if (!moving) throw new Error(`Unknown node ${movingId}`);
  const settings: LinkSettings = {
    freqHz: s.env.freqHz,
    bandwidthHz: s.env.bandwidthHz,
    kFactor: s.env.kFactor,
    pol: s.env.pol,
    sea,
    mimoGainDb: s.phy.mimoGainDb,
    marginDb: s.phy.marginDb,
    modes: lib.modes,
    numerology: lib.numerology,
  };
  const total = gdist(start, end);
  const brg = initialBearing(start, end);
  const others = s.nodes.filter((n) => n.id !== movingId).map((n) => toMeshNode(n, sea));
  const byId = new Map(others.map((n) => [n.id, n]));
  const alongM: number[] = [];
  const series: ProfileSeries[] = others.map((n) => ({ nodeId: n.id, meanPrDbm: [], p5PrDbm: [], rate95Bps: [] }));
  for (let i = 0; i < samples; i++) {
    const d = samples === 1 ? 0 : (total * i) / (samples - 1);
    alongM.push(d);
    const m = toMeshNode({ ...moving, position: destination(start, brg, d) }, sea);
    byId.set(m.id, m);
    others.forEach((o, k) => {
      const r = linkRecord(o, m, settings, byId);
      const sr = series[k]!;
      // Received at the moving node (o → m) for power; planning rate of the weaker direction.
      sr.meanPrDbm.push(r.ab.meanPrDbm);
      sr.p5PrDbm.push(r.ab.p5PrDbm);
      sr.rate95Bps.push(Math.min(r.ab.rate.rate95Bps, r.ba.rate.rate95Bps));
    });
  }
  return { movingId, start, end, alongM, series };
}

export interface EtaCurve {
  n: number[];
  usableAirtime: number[];
}
export function etaCurve(mac: MacParams, nMax = 40): EtaCurve {
  const n: number[] = [];
  const u: number[] = [];
  for (let k = 2; k <= nMax; k++) {
    n.push(k);
    u.push(usableAirtime(k, mac));
  }
  return { n, usableAirtime: u };
}
