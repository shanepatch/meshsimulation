import { describe, expect, it } from 'vitest';
import { elevationAmplitude, elevationPatternLossDb } from './elevationPattern';

const DEG = Math.PI / 180;
const uavOmni = { peakGainDbi: 2, verticalBeamwidthDeg: 60 };

describe('elevation pattern (§4.5, assumed shape)', () => {
  it('is 0 dB on the horizontal and 3 dB at half the beamwidth', () => {
    expect(elevationPatternLossDb(uavOmni, 0)).toBe(0);
    expect(elevationPatternLossDb(uavOmni, 30 * DEG)).toBeCloseTo(3, 12);
    expect(elevationPatternLossDb(uavOmni, -30 * DEG)).toBeCloseTo(3, 12);
  });

  it('never falls below the −10 dBi floor', () => {
    // 12·(90/60)² = 27 dB, capped at 2 − (−10) = 12 dB.
    expect(elevationPatternLossDb(uavOmni, -90 * DEG)).toBe(12);
  });

  it('tilt moves the peak', () => {
    expect(elevationPatternLossDb({ ...uavOmni, tiltDeg: -10 }, -10 * DEG)).toBeCloseTo(0, 12);
  });

  it('amplitude weight is the field ratio, and isotropic without a pattern', () => {
    expect(elevationAmplitude(uavOmni)(30 * DEG)).toBeCloseTo(10 ** (-3 / 20), 12);
    expect(elevationAmplitude(null)(1)).toBe(1);
  });
});
