import { describe, expect, it } from 'vitest';
import { resolveSea } from '../sea/seaState';
import { bankLossDb } from './bankLoss';
import { pathGain, pathGainMeanGH7, pathGainOutage, pathGainPercentileDb } from './pathGain';
import { twoRayDetailed } from './twoRayDetailed';

const F = 2.4e9;
const SS4 = resolveSea({ seaState: 4 });
const usv = (h = 1.2) => ({ heightM: h, heightSigmaM: SS4.heaveSigmaM, minHeightM: 0.3, waveBlockage: true });
const mast = { heightM: 25 };
const env = { freqHz: F, sea: SS4 };

describe('path-gain distribution (§4.3–4.6)', () => {
  it('fixed ends: one sample equal to the two-ray gain', () => {
    const p = pathGain(10_000, mast, { heightM: 121.92 }, env);
    expect(p.samples).toHaveLength(1);
    expect(p.meanDb).toBeCloseTo(twoRayDetailed(10_000, 25, 121.92, F, { sigmaHM: SS4.sigmaHM }).gainDb, 12);
    expect(pathGainPercentileDb(p, 0.05)).toBe(p.meanDb);
  });

  it('MRC: two antennas at (almost) the same height add 3.01 dB, and replace the 3 dB setting', () => {
    const one = pathGain(10_000, mast, { heightM: 121.92 }, env);
    const two = pathGain(10_000, { ...mast, diversitySpacingM: 1e-9 }, { heightM: 121.92 }, env);
    expect(two.branches).toBe(2);
    expect(two.meanDb - one.meanDb).toBeCloseTo(10 * Math.log10(2), 6);
  });

  it('MRC of two real heights is the power sum of the branches', () => {
    const d = 15_000;
    const two = pathGain(d, { heightM: 25, diversitySpacingM: 3 }, { heightM: 121.92 }, env);
    const g1 = twoRayDetailed(d, 25, 121.92, F, { sigmaHM: SS4.sigmaHM }).gainDb;
    const g2 = twoRayDetailed(d, 22, 121.92, F, { sigmaHM: SS4.sigmaHM }).gainDb;
    expect(two.meanDb).toBeCloseTo(10 * Math.log10(10 ** (g1 / 10) + 10 ** (g2 / 10)), 9);
  });

  it('diversity at both ends is rejected rather than guessed', () => {
    expect(() => pathGain(1000, { heightM: 25, diversitySpacingM: 2 }, { heightM: 1.5, diversitySpacingM: 0.5 }, env)).toThrow();
  });

  it('heave: probability sums to 1, percentile and outage are consistent', () => {
    const p = pathGain(10_000, usv(), mast, env);
    expect(p.samples).toHaveLength(64);
    expect(p.samples.reduce((a, s) => a + s.weight, 0)).toBeCloseTo(1, 12);
    const p5 = pathGainPercentileDb(p, 0.05);
    expect(p5).toBeLessThan(p.meanDb);
    expect(pathGainOutage(p, p5)).toBeLessThanOrEqual(0.05 + 1e-12);
    expect(pathGainOutage(p, p5 + 0.5)).toBeGreaterThan(0.03);
    expect(pathGainOutage(p, Infinity)).toBeCloseTo(1, 12);
  });

  it('both ends moving (USV ↔ USV): 64 × 64 grid', () => {
    const p = pathGain(4_000, usv(1.5), usv(1.5), env);
    expect(p.samples).toHaveLength(64 * 64);
    expect(p.samples.reduce((a, s) => a + s.weight, 0)).toBeCloseTo(1, 9);
  });

  it('the 64-sample mean agrees with the 7-point Gauss–Hermite mean (spec rule) to 0.2 dB', () => {
    for (const d of [2_000, 5_000, 10_000, 20_000]) {
      const p = pathGain(d, usv(), mast, env);
      expect(Math.abs(p.meanDb - pathGainMeanGH7(d, usv(), mast, env))).toBeLessThan(0.2);
    }
  });

  it('bank-angle loss applies only while turning', () => {
    expect(bankLossDb(false, 8)).toBe(0);
    expect(bankLossDb(true, 8)).toBe(8);
    expect(bankLossDb(true)).toBe(0);
  });
});
