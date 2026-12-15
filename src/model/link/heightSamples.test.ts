import { describe, expect, it } from 'vitest';
import { equalProbabilitySamples, gaussHermite7, heightSamples, normalQuantile } from './heightSamples';

const moment = (s: { z: number; weight: number }[], n: number) => s.reduce((a, x) => a + x.weight * x.z ** n, 0);

describe('height sampling (§4.3)', () => {
  it('normal quantiles', () => {
    expect(normalQuantile(0.5)).toBeCloseTo(0, 9);
    expect(normalQuantile(0.975)).toBeCloseTo(1.959964, 6);
    expect(normalQuantile(0.05)).toBeCloseTo(-1.644854, 6);
    expect(normalQuantile(0.001)).toBeCloseTo(-3.090232, 5);
  });

  it('7-point Gauss–Hermite integrates normal moments exactly (to degree 13)', () => {
    const gh = gaussHermite7();
    expect(gh).toHaveLength(7);
    expect(moment(gh, 0)).toBeCloseTo(1, 12);
    expect(moment(gh, 2)).toBeCloseTo(1, 12);
    expect(moment(gh, 4)).toBeCloseTo(3, 12);
    expect(moment(gh, 6)).toBeCloseTo(15, 10);
  });

  it('equal-probability samples: weights 1/N, symmetric, unit variance within 3 %', () => {
    const s = equalProbabilitySamples(64);
    expect(moment(s, 0)).toBeCloseTo(1, 12);
    expect(moment(s, 1)).toBeCloseTo(0, 9);
    expect(moment(s, 2)).toBeGreaterThan(0.97);
    expect(moment(s, 2)).toBeLessThan(1);
  });

  it('clamps the height at the minimum and collapses to one sample when fixed', () => {
    const h = heightSamples(1.2, 1, gaussHermite7(), 0.3);
    expect(Math.min(...h.map((x) => x.h))).toBe(0.3);
    expect(heightSamples(25, 0, gaussHermite7())).toEqual([{ h: 25, weight: 1 }]);
  });
});
