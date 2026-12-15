import { describe, expect, it } from 'vitest';
import { deepWaterWavelengthM, G, pmPeakPeriodS, resolveSea, SEA_STATE_TABLE } from './seaState';

describe('sea state table (assumed, agreed 15 Dec 2026)', () => {
  it('uses the Douglas band midpoints for Hs', () => {
    expect(SEA_STATE_TABLE.map((r) => r.hsM)).toEqual([0, 0.05, 0.3, 0.875, 1.875, 3.25, 5]);
  });

  it('Pierson–Moskowitz Tp ≈ 4.99·√Hs', () => {
    // (2π/0.877)·√(1/(0.21·9.80665)) = 7.164407 × 0.696835 = 4.99241
    expect(pmPeakPeriodS(1)).toBeCloseTo(4.99241, 4);
    expect(pmPeakPeriodS(1.875)).toBeCloseTo(4.99241 * Math.sqrt(1.875), 4);
    expect(pmPeakPeriodS(0)).toBe(0);
  });

  it('table values quoted to Shane on 15 Dec', () => {
    const tp = SEA_STATE_TABLE.map((r) => Math.round(pmPeakPeriodS(r.hsM) * 10) / 10);
    expect(tp).toEqual([0, 1.1, 2.7, 4.7, 6.8, 9.0, 11.2]);
  });

  it('deep-water wavelength g·T²/2π ≈ 1.56·T² (§4.4)', () => {
    expect(G / (2 * Math.PI)).toBeCloseTo(1.5608, 4);
    expect(deepWaterWavelengthM(10)).toBeCloseTo(156.08, 2);
  });
});

describe('resolveSea: one setting drives roughness, heave and blockage', () => {
  it('derives everything from the sea state', () => {
    const s = resolveSea({ seaState: 4 });
    expect(s.hsM).toBe(1.875);
    expect(s.sigmaHM).toBeCloseTo(1.875 / 4, 12);
    expect(s.heaveSigmaM).toBeCloseTo(0.25 * 1.875, 12);
    expect(s.crestHeightM).toBeCloseTo(0.9375, 12);
    expect(s.tpS).toBeCloseTo(pmPeakPeriodS(1.875), 12);
    expect(s.crestDistanceM).toBeCloseTo(deepWaterWavelengthM(s.tpS), 9);
  });

  it('Hs and each derived value can be overridden', () => {
    const s = resolveSea({ seaState: 4, hsM: 2, tpS: 10, sigmaHM: 0.3, heaveSigmaM: 0.4 });
    expect(s).toMatchObject({ hsM: 2, tpS: 10, sigmaHM: 0.3, heaveSigmaM: 0.4, crestHeightM: 1 });
  });

  it('calm sea: no roughness, no heave, no crest', () => {
    expect(resolveSea({ seaState: 0 })).toMatchObject({ hsM: 0, sigmaHM: 0, heaveSigmaM: 0, crestHeightM: 0, crestDistanceM: 0 });
  });

  it('rejects negative Hs', () => {
    expect(() => resolveSea({ hsM: -1 })).toThrow();
  });
});
