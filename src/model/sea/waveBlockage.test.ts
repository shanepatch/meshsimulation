import { describe, expect, it } from 'vitest';
import { R_E } from '../propagation/constants';
import { resolveSea, type SeaParams } from './seaState';
import { waveBlockageLossDb } from './waveBlockage';

const F = 2.4e9;
const A = (4 / 3) * R_E;

describe('wave blockage (§4.4, approx.)', () => {
  it('ray grazing the crest (v = 0) loses J(0) = 6.033 dB', () => {
    // Flat path 1.2 m ↔ 1.2 m over 1 km, crest 50 m out. Ray height there: 1.2 − 50·950/(2a).
    const z = 1.2 - (50 * 950) / (2 * A);
    const sea: SeaParams = { ...resolveSea({ hsM: 1 }), crestHeightM: z, crestDistanceM: 50 };
    // J(0) = 6.9 + 20·log10(√1.01 − 0.1) = 6.9 + 20·log10(0.904988) = 6.9 − 0.86715 = 6.03285
    expect(waveBlockageLossDb(1.2, 1.2, 1000, F, sea)).toBeCloseTo(6.03285, 4);
  });

  it('no loss when the ray clears the crest well, the sea is calm, or the crest is beyond the far end', () => {
    expect(waveBlockageLossDb(1.5, 121.92, 10_000, F, resolveSea({ seaState: 2 }))).toBe(0);
    expect(waveBlockageLossDb(1.2, 25, 10_000, F, resolveSea({ seaState: 0 }))).toBe(0);
    const sea = resolveSea({ seaState: 6 });
    expect(waveBlockageLossDb(1.2, 25, sea.crestDistanceM * 0.9, F, sea)).toBe(0);
  });

  it('loss grows as the antenna drops toward the crest', () => {
    const sea = resolveSea({ seaState: 4 });
    const l = [1.5, 1.2, 0.9, 0.6].map((h) => waveBlockageLossDb(h, 25, 10_000, F, sea));
    for (let i = 1; i < l.length; i++) expect(l[i]!).toBeGreaterThanOrEqual(l[i - 1]!);
    expect(l[3]!).toBeGreaterThan(6);
  });
});
