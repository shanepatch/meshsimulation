import { waveBlockageLossDb } from '../sea/waveBlockage';
import type { SeaParams } from '../sea/seaState';
import { elevationAmplitude, type ElevationPattern } from './elevationPattern';
import { DEFAULT_HEIGHT_SAMPLES, equalProbabilitySamples, gaussHermite7, heightSamples, type WeightedSample } from './heightSamples';
import { twoRayDetailed, type Polarisation } from './twoRayDetailed';

/**
 * Path-gain distribution of one link over the motion of its ends (SPEC §4.3–4.6).
 *
 * "Path gain" here is everything between the two antenna peaks except free-space loss:
 * two-ray excess, elevation-pattern weighting of each ray, wave blockage on the direct ray, and
 * maximal-ratio combining of two antennas at different heights. Milestone 3 adds Tx power,
 * antenna peak gains, feeder losses, FSPL and the MIMO setting to turn it into SNR.
 *
 * MIMO convention (same as the Range Planner's budget.ts, agreed with Shane 15 Dec 2026):
 * - one antenna height: a single branch is returned here; M3 adds the fixed MIMO combining gain;
 * - two heights: the two branch powers are summed here (MRC: SNRs add), which REPLACES the 3 dB,
 *   so M3 adds (mimoGainDb − 3) dB, i.e. 0 dB at the default.
 */

export interface PathEnd {
  /** Nominal antenna height above mean sea level (m): above waterline for USVs and ships, AMSL for UAVs. */
  heightM: number;
  /** σ of vertical motion (m): USV heave (default 0.25·Hs, set by the caller) or UAV altitude hold. 0 = fixed. */
  heightSigmaM?: number;
  /** Clamp for the moving height (m); 0.3 m for USVs (§4.3). */
  minHeightM?: number;
  /** Second antenna this far below the first (m); 0 = single antenna (§4.6). */
  diversitySpacingM?: number;
  elevationPattern?: ElevationPattern | null;
  /** Low sea-surface antenna: apply wave blockage of the direct ray near this end (§4.4). */
  waveBlockage?: boolean;
}

export interface PathEnv {
  freqHz: number;
  kFactor?: number;
  pol?: Polarisation;
  sea: SeaParams;
  /** Equal-probability samples per moving end (default 64). */
  samples?: number;
}

export interface PathSample {
  h1M: number;
  h2M: number;
  weight: number;
  los: boolean;
  /** Combined path gain (dB); −Infinity when no branch has line of sight. */
  gainDb: number;
  /** Wave-blockage loss on the direct ray of the first antenna pair (dB). */
  blockageDb: number;
  /** Elevation-pattern loss on the direct ray of the first antenna pair (dB). */
  directPatternLossDb: number;
}

export interface PathGainDistribution {
  /** Samples sorted by gainDb, ascending. */
  samples: PathSample[];
  /** 1 or 2: number of receive branches combined by MRC. */
  branches: 1 | 2;
  /** Fraction of the time (probability mass) with line of sight. */
  losFraction: number;
  /** Power-mean path gain (dB): 10·log10 Σ w·10^(g/10). */
  meanDb: number;
  /** Mean wave-blockage loss and direct-ray pattern loss (dB, probability-weighted). */
  meanBlockageDb: number;
  meanDirectPatternLossDb: number;
}

function distribution(d: number, end1: PathEnd, end2: PathEnd, env: PathEnv, rule: WeightedSample[]): PathGainDistribution {
  if ((end1.diversitySpacingM ?? 0) > 0 && (end2.diversitySpacingM ?? 0) > 0)
    throw new Error('Height diversity at both ends of one link is not modelled (SPEC §4.6 covers one node).');
  const k = env.kFactor ?? 4 / 3;
  const pat1 = elevationAmplitude(end1.elevationPattern);
  const pat2 = elevationAmplitude(end2.elevationPattern);
  const s1 = heightSamples(end1.heightM, end1.heightSigmaM ?? 0, rule, end1.minHeightM);
  const s2 = heightSamples(end2.heightM, end2.heightSigmaM ?? 0, rule, end2.minHeightM);
  const div1 = end1.diversitySpacingM ?? 0;
  const div2 = end2.diversitySpacingM ?? 0;
  const branches: 1 | 2 = div1 > 0 || div2 > 0 ? 2 : 1;

  const samples: PathSample[] = [];
  for (const a of s1)
    for (const b of s2) {
      const pairs: [number, number][] = [[a.h, b.h]];
      if (div1 > 0) pairs.push([a.h - div1, b.h]);
      if (div2 > 0) pairs.push([a.h, b.h - div2]);
      let power = 0;
      let los = false;
      let blockageDb = 0;
      let directPatternLossDb = 0;
      pairs.forEach(([h1, h2], i) => {
        let block = 0;
        if (end1.waveBlockage) block += waveBlockageLossDb(h1, h2, d, env.freqHz, env.sea, k);
        if (end2.waveBlockage) block += waveBlockageLossDb(h2, h1, d, env.freqHz, env.sea, k);
        const r = twoRayDetailed(d, h1, h2, env.freqHz, {
          k,
          sigmaHM: env.sea.sigmaHM,
          pol: env.pol ?? 'V',
          pattern1: pat1,
          pattern2: pat2,
          directLossDb: block,
        });
        if (i === 0) {
          blockageDb = block;
          directPatternLossDb = r.directPatternLossDb;
        }
        if (r.los) {
          los = true;
          power += 10 ** (r.gainDb / 10);
        }
      });
      samples.push({
        h1M: a.h,
        h2M: b.h,
        weight: a.weight * b.weight,
        los,
        gainDb: los ? 10 * Math.log10(power) : -Infinity,
        blockageDb,
        directPatternLossDb,
      });
    }
  samples.sort((p, q) => p.gainDb - q.gainDb);
  let pw = 0;
  let losFraction = 0;
  let meanBlockageDb = 0;
  let meanDirectPatternLossDb = 0;
  for (const s of samples) {
    if (s.los) {
      pw += s.weight * 10 ** (s.gainDb / 10);
      losFraction += s.weight;
    }
    meanBlockageDb += s.weight * s.blockageDb;
    meanDirectPatternLossDb += s.weight * s.directPatternLossDb;
  }
  return {
    samples,
    branches,
    losFraction,
    meanDb: pw > 0 ? 10 * Math.log10(pw) : -Infinity,
    meanBlockageDb,
    meanDirectPatternLossDb,
  };
}

/** Path-gain distribution at ground range d (m) using equal-probability height samples. */
export function pathGain(d: number, end1: PathEnd, end2: PathEnd, env: PathEnv): PathGainDistribution {
  return distribution(d, end1, end2, env, equalProbabilitySamples(env.samples ?? DEFAULT_HEIGHT_SAMPLES));
}

/** Cross-check: the power-mean path gain (dB) by 7-point Gauss–Hermite quadrature (the spec's rule). */
export function pathGainMeanGH7(d: number, end1: PathEnd, end2: PathEnd, env: PathEnv): number {
  return distribution(d, end1, end2, env, gaussHermite7()).meanDb;
}

/**
 * Path gain (dB) exceeded with probability 1 − p, i.e. the p-quantile (p = 0.05 for the C2 planning value).
 * Weighted empirical quantile, linear between the probability midpoints of adjacent samples.
 */
export function pathGainPercentileDb(dist: PathGainDistribution, p: number): number {
  const s = dist.samples;
  if (s.length === 1) return s[0]!.gainDb;
  let cum = 0;
  let prevMid = -Infinity;
  let prevG = s[0]!.gainDb;
  for (const x of s) {
    const mid = cum + x.weight / 2;
    if (p <= mid) {
      if (!Number.isFinite(prevMid) || !Number.isFinite(prevG)) return x.gainDb;
      return prevG + ((x.gainDb - prevG) * (p - prevMid)) / (mid - prevMid);
    }
    cum += x.weight;
    prevMid = mid;
    prevG = x.gainDb;
  }
  return s[s.length - 1]!.gainDb;
}

/** Fraction of time (probability mass) the path gain is below thresholdDb; no line of sight counts as outage. */
export function pathGainOutage(dist: PathGainDistribution, thresholdDb: number): number {
  let o = 0;
  for (const x of dist.samples) if (x.gainDb < thresholdDb) o += x.weight;
  return o;
}
