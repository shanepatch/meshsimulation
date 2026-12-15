import { describe, expect, it } from 'vitest';
import { abs, cx, sqrt } from './complex';
import { knifeEdgeJ } from './diffraction';
import { fsplDb } from './fspl';
import { angleDiff, destination, gdist, initialBearing } from './geo';
import { directionalPatternLossDb } from './pattern';
import { radioHorizon, TWO_RAY_FLOOR_DB, twoRayGainDb } from './tworay';

describe('complex', () => {
  it('principal sqrt matches numpy branch', () => {
    const r = sqrt(cx(-4, -1e-12));
    expect(r.re).toBeCloseTo(0, 6);
    expect(r.im).toBeCloseTo(-2, 6);
    expect(abs(sqrt(cx(3, 4)))).toBeCloseTo(Math.sqrt(5), 12);
  });
});

describe('geo', () => {
  it('destination round-trips with gdist / bearing', () => {
    const s = { lat: -35.094, lon: 150.8054 };
    const p = destination(s, 155, 75e3);
    expect(gdist(s, p)).toBeCloseTo(75e3, 3);
    expect(initialBearing(s, p)).toBeCloseTo(155, 6);
  });
  it('angleDiff wraps', () => {
    expect(angleDiff(5, 355)).toBe(10);
    expect(angleDiff(355, 5)).toBe(-10);
  });
});

describe('fspl', () => {
  it('2.4 GHz at 1 km ≈ 100.05 dB', () => {
    expect(fsplDb(1000, 2.4e9)).toBeCloseTo(100.05, 1);
  });
});

describe('two-ray', () => {
  it('horizon for 914.4 m / 12.5 m at k=4/3 ≈ 139.2 km', () => {
    expect(radioHorizon(914.4, 12.5, 4 / 3) / 1e3).toBeCloseTo(139.2, 1);
  });
  it('beyond horizon is not LOS', () => {
    expect(twoRayGainDb(150e3, 914.4, 12.5, 2.4e9).los).toBe(false);
  });
  it('gain bounded by +6 dB and the floor', () => {
    for (let d = 1e3; d < 139e3; d += 137) {
      const g = twoRayGainDb(d, 914.4, 12.5, 2.4e9);
      expect(g.gainDb).toBeLessThanOrEqual(6.03);
      expect(g.gainDb).toBeGreaterThanOrEqual(TWO_RAY_FLOOR_DB);
    }
  });
});

describe('pattern', () => {
  it('0 on boresight, 3 dB at half beamwidth, capped at gain + 5', () => {
    expect(directionalPatternLossDb(0, 30, 17)).toBe(0);
    expect(directionalPatternLossDb(15, 30, 17)).toBeCloseTo(3, 9);
    expect(directionalPatternLossDb(180, 30, 17)).toBe(22);
  });
});

describe('knife edge', () => {
  it('J(0) ≈ 6 dB, 0 below v = −0.78', () => {
    expect(knifeEdgeJ(0)).toBeCloseTo(6.0, 0);
    expect(knifeEdgeJ(-1)).toBe(0);
  });
});
