import { linkBudget, type LinkResult } from './budget';
import { destination, gdist, initialBearing } from './geo';
import { radioHorizon } from './tworay';
import { obstacleLoss } from './diffraction';
import type { AirVehicle, GroundNode, Leg, LinkEnv, Obstacle } from './types';

export interface ProfileSample {
  /** Abscissa (m): range from node for rangeProfile, distance down the leg for legProfile. */
  x: number;
  rangeM: number;
  bearingDeg: number;
  link: LinkResult;
  /** Obstacle giving the diffraction loss at this sample (legProfile with obstacles), else null. */
  obstacle?: string | null;
}

export interface Profile {
  samples: ProfileSample[];
  /** Radio horizon range from the node (m). */
  horizonRangeM: number;
}

export interface ProfileOptions {
  maxM?: number;
  stepM?: number;
  /** Bearing from node for rangeProfile (deg T). Defaults to the boresight (or 0 for omni). */
  bearingDeg?: number;
  /** Obstacles for knife-edge loss (legProfile only; radial coverage handles them as shadow sectors). */
  obstacles?: readonly Obstacle[];
}

/** Link vs range from a node along one radial (spec §6.1: 0–200 km in 100 m steps). */
export function rangeProfile(
  node: GroundNode,
  air: AirVehicle,
  env: LinkEnv,
  opts: ProfileOptions = {},
): Profile {
  const maxM = opts.maxM ?? 200e3;
  const stepM = opts.stepM ?? 100;
  const bearingDeg = opts.bearingDeg ?? node.boresightDeg ?? 0;
  const samples: ProfileSample[] = [];
  for (let x = stepM; x <= maxM + 1e-6; x += stepM) {
    samples.push({ x, rangeM: x, bearingDeg, link: linkBudget(node, air, env, { rangeM: x, bearingDeg }) });
  }
  return { samples, horizonRangeM: radioHorizon(air.altitudeAmslM, node.antennaAmslM, env.kFactor) };
}

/** Link from a node to the aircraft as it flies down the leg. */
export function legProfile(
  node: GroundNode,
  air: AirVehicle,
  env: LinkEnv,
  leg: Leg,
  opts: Omit<ProfileOptions, 'bearingDeg'> = {},
): Profile {
  const maxM = opts.maxM ?? leg.lengthM;
  const stepM = opts.stepM ?? 100;
  const samples: ProfileSample[] = [];
  for (let x = 0; x <= maxM + 1e-6; x += stepM) {
    const p = destination(leg.start, leg.bearingDeg, x);
    const rangeM = gdist(node.position, p);
    const bearingDeg = initialBearing(node.position, p);
    const obs = opts.obstacles?.length
      ? obstacleLoss(node.position, node.antennaAmslM, air.altitudeAmslM, rangeM, bearingDeg, opts.obstacles, env.freqHz, env.kFactor)
      : { lossDb: 0, obstacle: null };
    samples.push({
      x,
      rangeM,
      bearingDeg,
      link: linkBudget(node, air, env, { rangeM, bearingDeg, obstacleLossDb: obs.lossDb }),
      obstacle: obs.obstacle,
    });
  }
  return { samples, horizonRangeM: radioHorizon(air.altitudeAmslM, node.antennaAmslM, env.kFactor) };
}

/** Range from the node (m) at abscissa x, linearly interpolated between samples. */
export function rangeAtX(profile: Profile, x: number): number | null {
  const s = profile.samples;
  if (!s.length) return null;
  if (x <= s[0]!.x) return s[0]!.rangeM;
  for (let i = 1; i < s.length; i++) {
    const b = s[i]!;
    if (x <= b.x) {
      const a = s[i - 1]!;
      return a.rangeM + ((b.rangeM - a.rangeM) * (x - a.x)) / (b.x - a.x);
    }
  }
  return s[s.length - 1]!.rangeM;
}
