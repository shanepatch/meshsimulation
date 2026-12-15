import { knifeEdgeJ } from './diffraction';
import { angleDiff, destination, gdist, initialBearing } from './geo';
import type { Profile } from './profile';
import { radioHorizon } from './tworay';
import type { AirVehicle, GroundNode, LinkEnv, Obstacle, ObstacleDef } from './types';
import { C, DEG, R_E } from './constants';

/** Diffraction loss above which a path is reported as shadowed (spec §5.5). */
export const SHADOW_THRESHOLD_DB = 3;

/** Enabled obstacles with a confirmed position, in model form. */
export function activeObstacles(defs: readonly ObstacleDef[]): Obstacle[] {
  const out: Obstacle[] = [];
  for (const d of defs) {
    if (!d.enabled || d.lat === null || d.lon === null || !Number.isFinite(d.lat) || !Number.isFinite(d.lon)) continue;
    out.push({ name: d.name, lat: d.lat, lon: d.lon, heightM: d.heightM, allowanceM: d.allowanceM, radiusM: d.radiusM, notes: d.notes });
  }
  return out;
}

export interface ShadowRun {
  obstacle: string;
  startX: number;
  endX: number;
  maxLossDb: number;
}

/** Stretches of a (leg) profile where obstacle loss exceeds the threshold. */
export function shadowRuns(profile: Profile, thresholdDb = SHADOW_THRESHOLD_DB): ShadowRun[] {
  const out: ShadowRun[] = [];
  let cur: ShadowRun | null = null;
  for (const s of profile.samples) {
    const J = s.link.obstacleLossDb;
    const name = s.obstacle ?? null;
    if (J > thresholdDb && name) {
      if (cur && cur.obstacle === name) {
        cur.endX = s.x;
        cur.maxLossDb = Math.max(cur.maxLossDb, J);
      } else {
        if (cur) out.push(cur);
        cur = { obstacle: name, startX: s.x, endX: s.x, maxLossDb: J };
      }
    } else if (cur) {
      out.push(cur);
      cur = null;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** One bearing of a radial shadow: loss > threshold from startM to endM (range from node). */
export interface ShadowRay {
  bearingDeg: number;
  startM: number;
  endM: number;
  maxLossDb: number;
}

export interface NodeShadow {
  obstacle: string;
  /** Contiguous groups of rays (each group is drawn as one polygon). */
  groups: ShadowRay[][];
  maxLossDb: number;
  bearingStep: number;
}

/**
 * Radial shadow sectors behind each obstacle, as seen from the node at its current position.
 * Scans bearings around the obstacle and ranges out to the radio horizon (or maxM).
 * Same maths as obstacleLoss() (spec §5.5), with the node→obstacle geometry hoisted out of the loop.
 */
export function nodeShadows(
  node: GroundNode,
  air: AirVehicle,
  env: LinkEnv,
  obstacles: readonly Obstacle[],
  opts: { maxM?: number; rangeStepM?: number; bearingStepDeg?: number; thresholdDb?: number } = {},
): NodeShadow[] {
  const maxM = Math.min(opts.maxM ?? 200e3, radioHorizon(air.altitudeAmslM, node.antennaAmslM, env.kFactor));
  const dr = opts.rangeStepM ?? 250;
  const db = opts.bearingStepDeg ?? 0.1;
  const thr = opts.thresholdDb ?? SHADOW_THRESHOLD_DB;
  const lam = C / env.freqHz;
  const a = env.kFactor * R_E;
  const h1 = air.altitudeAmslM;
  const h2 = node.antennaAmslM;
  const out: NodeShadow[] = [];
  for (const o of obstacles) {
    const dO = gdist(node.position, o);
    if (dO < 1 || dO >= maxM) continue;
    const bO = initialBearing(node.position, o);
    const H = o.heightM + (o.allowanceM ?? 0);
    // Lateral reach: radius + largest first Fresnel radius (at most √(λ·dO)), plus margin.
    const reach = o.radiusM + Math.sqrt(lam * dO) * 1.2;
    const half = reach >= dO ? 90 : (Math.asin(reach / dO) * 180) / Math.PI + db;
    const groups: ShadowRay[][] = [];
    let group: ShadowRay[] = [];
    let maxAll = 0;
    for (let b = bO - half; b <= bO + half + 1e-9; b += db) {
      const bearingDeg = (b + 360) % 360;
      let start = -1;
      let end = -1;
      let maxJ = 0;
      // Geometry node→obstacle is fixed for this bearing; only the path length d varies.
      const delta = angleDiff(bO, bearingDeg) * DEG;
      const sAlong = dO * Math.cos(delta);
      const xLat = Math.abs(dO * Math.sin(delta));
      if (sAlong > 0) {
        for (let d = Math.max(sAlong + dr, dr); d <= maxM; d += dr) {
          const f1 = Math.sqrt((lam * sAlong * (d - sAlong)) / d);
          if (xLat > o.radiusM + f1) continue;
          const z = h2 + ((h1 - h2) * sAlong) / d - (sAlong * (d - sAlong)) / (2 * a);
          const J = knifeEdgeJ((Math.SQRT2 * (H - z)) / f1);
          if (J > thr) {
            if (start < 0) start = d;
            end = d;
            maxJ = Math.max(maxJ, J);
          }
        }
      }
      if (start >= 0) {
        group.push({ bearingDeg, startM: start, endM: Math.min(end + dr, maxM), maxLossDb: maxJ });
        maxAll = Math.max(maxAll, maxJ);
      } else if (group.length) {
        groups.push(group);
        group = [];
      }
    }
    if (group.length) groups.push(group);
    if (groups.length) out.push({ obstacle: o.name, groups, maxLossDb: maxAll, bearingStep: db });
  }
  return out;
}

/** Point at a given bearing/range from the node (helper for drawing). */
export const rayPoint = destination;
