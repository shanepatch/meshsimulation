import { describe, expect, it } from 'vitest';
import { ftToM } from '../propagation/units';
import { pathGain, pathGainPercentileDb, type PathEnd } from '../link/pathGain';
import { DEFAULT_UAV_ALTITUDE_SIGMA_M, USV_MIN_HEIGHT_M } from '../link/heightSamples';
import { resolveSea, type DouglasSeaState } from '../sea/seaState';
import { waveBlockageLossDb } from '../sea/waveBlockage';

/**
 * SPEC §11: USV with its antenna 1.2 m above the waterline, in sea states 2 and 4.
 * Far ends from the §7.1 reference mission: a 25 m ship mast (fixed) and the logistics UAV at 400 ft
 * (altitude-hold σ = 5 m). 2.4 GHz, k = 4/3, vertical polarisation, isotropic elevation patterns.
 *
 * Expected values come from the independent Python reference scripts/reference/usv_reference.py
 * (the Range Planner's Appendix A two-ray, extended with heave and wave blockage). Path gain is in dB
 * relative to free space: mean = power mean over heave, p5 = 5th percentile, block = mean wave-blockage loss.
 */
const F = 2.4e9;
const FAR: Record<string, PathEnd> = {
  mast25: { heightM: 25 },
  uav400ft: { heightM: ftToM(400), heightSigmaM: DEFAULT_UAV_ALTITUDE_SIGMA_M },
};

// [sea state, far end, range (m), mean (dB), p5 (dB), mean blockage (dB)]
const REFERENCE: [DouglasSeaState, string, number, number, number, number][] = [
  [2, 'mast25', 2000, 1.465, 0.657, 0.0],
  [2, 'mast25', 5000, -5.66, -6.614, 0.0],
  [2, 'mast25', 10000, -12.928, -13.879, 0.0],
  [2, 'mast25', 20000, -9.253, -9.266, 0.0],
  [2, 'uav400ft', 2000, -1.728, -3.154, 0.0],
  [2, 'uav400ft', 5000, 4.115, 3.808, 0.0],
  [2, 'uav400ft', 10000, 1.095, 0.132, 0.0],
  [2, 'uav400ft', 20000, -5.276, -6.464, 0.0],
  [4, 'mast25', 2000, 0.287, -10.423, 1.836],
  [4, 'mast25', 5000, -5.417, -7.467, 3.737],
  [4, 'mast25', 10000, -7.958, -9.834, 4.488],
  [4, 'mast25', 20000, -16.587, -31.106, 4.995],
  [4, 'uav400ft', 2000, -0.0, -0.053, 0.0],
  [4, 'uav400ft', 5000, 1.504, -3.102, 0.183],
  [4, 'uav400ft', 10000, 0.069, -10.033, 1.963],
  [4, 'uav400ft', 20000, -5.134, -7.471, 3.643],
];

describe('SPEC §11 USV at 1.2 m: matches the Python reference', () => {
  it.each(REFERENCE)('sea state %i, %s at %i m', (ss, far, d, mean, p5, block) => {
    const sea = resolveSea({ seaState: ss });
    const usv: PathEnd = { heightM: 1.2, heightSigmaM: sea.heaveSigmaM, minHeightM: USV_MIN_HEIGHT_M, waveBlockage: true };
    const p = pathGain(d, usv, FAR[far]!, { freqHz: F, sea });
    expect(Math.abs(p.meanDb - mean)).toBeLessThan(0.01);
    expect(Math.abs(pathGainPercentileDb(p, 0.05) - p5)).toBeLessThan(0.01);
    expect(Math.abs(p.meanBlockageDb - block)).toBeLessThan(0.01);
  });
});

describe('SPEC §11 USV at 1.2 m: hand checks', () => {
  it('sea state 2: the crest never reaches the ray, so blockage is zero', () => {
    // Hs = 0.3 m, crest 0.15 m high at 1.5608·Tp² = 1.5608·2.735² = 11.68 m from the USV.
    // Even at the lowest heave sample (1.2 − 2.42·0.075 = 1.02 m) the ray there is at 1.05 m, 0.90 m above the crest;
    // F1 ≈ √(λ·x) = √(0.1249·11.68) = 1.21 m, so v = √2·(−0.90)/1.21 = −1.05 < −0.78 ⇒ J = 0.
    const sea = resolveSea({ seaState: 2 });
    expect(sea.crestDistanceM).toBeCloseTo(11.68, 1);
    expect(waveBlockageLossDb(1.02, 25, 10_000, F, sea)).toBe(0);
  });

  it('sea state 4: rough sea kills the reflection on the steep UAV path at 2 km (gain ≈ 0 dB)', () => {
    // Reflection point ≈ 2000·1.2/(1.2 + 121.9) = 19.5 m from the USV; ψ ≈ atan(1.2/19.5) = 3.5°.
    // Ament: 2π·σh·sinψ/λ = 2π·0.469·0.0614/0.1249 = 1.45 ⇒ ρ = exp(−2·1.45²) = 0.015, so |E| ≈ 1.
    const sea = resolveSea({ seaState: 4 });
    const usv: PathEnd = { heightM: 1.2, heightSigmaM: sea.heaveSigmaM, minHeightM: USV_MIN_HEIGHT_M, waveBlockage: true };
    const p = pathGain(2_000, usv, FAR.uav400ft!, { freqHz: F, sea });
    expect(Math.abs(p.meanDb)).toBeLessThan(0.2);
  });

  it('sea state 4: heave spread is 0.25·Hs = 0.47 m, and the clamp at 0.3 m is reached', () => {
    const sea = resolveSea({ seaState: 4 });
    expect(sea.heaveSigmaM).toBeCloseTo(0.46875, 9);
    const usv: PathEnd = { heightM: 1.2, heightSigmaM: sea.heaveSigmaM, minHeightM: USV_MIN_HEIGHT_M, waveBlockage: true };
    const p = pathGain(10_000, usv, FAR.mast25!, { freqHz: F, sea });
    expect(Math.min(...p.samples.map((s) => s.h1M))).toBe(0.3);
  });
});
