import { describe, expect, it } from 'vitest';
import { abs } from '../propagation/complex';
import { R_E } from '../propagation/constants';
import { twoRayGainDb } from '../propagation/tworay';
import { twoRayDetailed } from './twoRayDetailed';

describe('twoRayDetailed reproduces the copied Range Planner core (V-pol, no patterns, no blockage)', () => {
  const ds = [0.5, 50, 500, 2_000, 5_000, 12_000, 30_000, 80_000, 150_000];
  const hs: [number, number][] = [
    [1.2, 25],
    [1.5, 121.92],
    [25, 1524],
    [121.92, 1524],
    [150, 60.96],
    [1.5, 1.5],
  ];
  const fs = [400e6, 2.4e9, 4.9e9];
  const env: [number, number][] = [
    [4 / 3, 0.5],
    [1, 0.075],
    [2, 1.25],
  ];
  for (const f of fs)
    for (const [h1, h2] of hs)
      for (const [k, sh] of env)
        it(`f=${f / 1e6} MHz h=${h1}/${h2} m k=${k.toFixed(2)} σh=${sh}`, () => {
          for (const d of ds) {
            const ref = twoRayGainDb(d, h1, h2, f, k, sh);
            const r = twoRayDetailed(d, h1, h2, f, { k, sigmaHM: sh });
            expect(r.los).toBe(ref.los);
            expect(Math.abs(r.gainDb - ref.gainDb)).toBeLessThan(1e-9);
          }
        });
});

describe('twoRayDetailed extensions', () => {
  const F = 2.4e9;

  it('horizontal polarisation reflects more strongly than vertical away from grazing', () => {
    const v = twoRayDetailed(2_000, 121.92, 25, F, { pol: 'V' }).geometry!;
    const h = twoRayDetailed(2_000, 121.92, 25, F, { pol: 'H' }).geometry!;
    expect(v.grazingRad * (180 / Math.PI)).toBeGreaterThan(3);
    expect(abs(h.gamma)).toBeGreaterThan(abs(v.gamma));
    expect(abs(h.gamma)).toBeLessThanOrEqual(1);
  });

  it('a huge direct-ray loss leaves only the reflected ray: 20·log10(D·ρ·|Γ|)', () => {
    const r = twoRayDetailed(10_000, 1.2, 25, F, { sigmaHM: 0.2, directLossDb: 400 });
    const g = r.geometry!;
    expect(r.gainDb).toBeCloseTo(20 * Math.log10(g.divergence * g.roughness * abs(g.gamma)), 9);
  });

  it('ray elevation angles follow the curved-earth geometry', () => {
    const a = (4 / 3) * R_E;
    const d = 10_000;
    const g = twoRayDetailed(d, 1000, 100, F).geometry!;
    // Direct: atan2(Δh, d) − d/2a at each end; they sum to −d/a.
    expect(g.directElev1Rad + g.directElev2Rad).toBeCloseTo(-d / a, 12);
    expect(g.directElev1Rad).toBeCloseTo(Math.atan2(-900, d) - d / (2 * a), 12);
    // Reflected ray leaves the higher end more steeply than the direct ray, and both ends look down.
    expect(g.reflElev1Rad).toBeLessThan(g.directElev1Rad);
    expect(g.reflElev2Rad).toBeLessThan(0);
    // Symmetric geometry: equal heights give equal reflected angles.
    const s = twoRayDetailed(d, 50, 50, F).geometry!;
    expect(s.reflElev1Rad).toBeCloseTo(s.reflElev2Rad, 9);
  });

  it('pattern weights each ray at its own angle; direct-ray pattern loss is reported', () => {
    const steep = (e: number) => (e > -0.05 ? 1 : 0.1); // −20 dB below −2.9°
    const r = twoRayDetailed(3_000, 1524, 1.5, F, { pattern1: steep });
    const g = r.geometry!;
    expect(g.directElev1Rad).toBeLessThan(-0.05);
    expect(r.directPatternLossDb).toBeCloseTo(20, 9);
  });
});
