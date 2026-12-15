import { C, R_E } from './constants';
import { angleDiff, gdist, initialBearing, type LatLon } from './geo';
import type { Obstacle } from './types';

/** Single knife-edge diffraction loss J(v) in dB (ITU-R P.526). */
export function knifeEdgeJ(v: number): number {
  if (v <= -0.78) return 0;
  return 6.9 + 20 * Math.log10(Math.sqrt((v - 0.1) ** 2 + 1) + v - 0.1);
}

export interface ObstacleLoss {
  lossDb: number;
  /** Name of the obstacle producing the largest loss, or null. */
  obstacle: string | null;
}

/**
 * Largest single knife-edge loss among obstacles near the node→aircraft path (spec §5.5).
 * h2: node antenna AMSL; h1: aircraft AMSL; d: ground range (m); b: bearing node→aircraft (deg).
 */
export function obstacleLoss(
  node: LatLon,
  h2: number,
  h1: number,
  d: number,
  b: number,
  obstacles: readonly Obstacle[],
  fHz: number,
  k = 4 / 3,
): ObstacleLoss {
  const a = k * R_E;
  const lam = C / fHz;
  let best: ObstacleLoss = { lossDb: 0, obstacle: null };
  for (const o of obstacles) {
    const dO = gdist(node, o);
    const delta = angleDiff(initialBearing(node, o), b) * (Math.PI / 180);
    const s = dO * Math.cos(delta);
    const x = dO * Math.sin(delta);
    if (!(s > 0 && s < d)) continue;
    const z = h2 + ((h1 - h2) * s) / d - (s * (d - s)) / (2 * a);
    const f1 = Math.sqrt((lam * s * (d - s)) / d);
    if (Math.abs(x) > o.radiusM + f1) continue;
    const H = o.heightM + (o.allowanceM ?? 0);
    const J = knifeEdgeJ((Math.SQRT2 * (H - z)) / f1);
    if (J > best.lossDb) best = { lossDb: J, obstacle: o.name };
  }
  return best;
}
