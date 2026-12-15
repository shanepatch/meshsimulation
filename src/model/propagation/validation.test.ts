/**
 * Spec §9 validation cases: must match within ±0.5 km / ±0.5 dB.
 * Bellambi uses 17 dBi on boresight with no pattern loss, as §9 specifies.
 */
import { describe, expect, it } from 'vitest';
import { linkBudget } from './budget';
import { firstLoss, horizonX, nullBands } from './events';
import { beecroft as beecroftOp, bellambi, env, leg as defaultLeg, phoenix, SPEC9_BEECROFT_POSITION } from './fixtures/nmp1983';
import { gdist, initialBearing } from './geo';
import { legProfile, rangeProfile } from './profile';
import type { AirVehicle, GroundNode } from './types';
import { ftToM } from './units';

// §9 reference values were computed with Beecroft at the spec §4.1 position, not the surveyed OP.
const beecroft: GroundNode = { ...beecroftOp, position: SPEC9_BEECROFT_POSITION };
const leg = { ...defaultLeg, start: SPEC9_BEECROFT_POSITION };
const KM = 0.5e3; // ±0.5 km
const DB = 0.5;
const at = (ft: number): AirVehicle => ({ ...phoenix, altitudeAmslM: ftToM(ft) });
const bellambiNoPattern: GroundNode = { ...bellambi, antennaType: 'omni' };

function expectBands(actual: { startX: number; endX: number }[], expected: [number, number][]) {
  expect(actual.length).toBe(expected.length);
  expected.forEach(([s, e], i) => {
    expect(Math.abs(actual[i]!.startX - s * 1e3)).toBeLessThanOrEqual(KM);
    expect(Math.abs(actual[i]!.endX - e * 1e3)).toBeLessThanOrEqual(KM);
  });
}

describe('§9 validation', () => {
  it('Beecroft ↔ Bellambi: 81.4 km / 008°', () => {
    expect(Math.abs(gdist(beecroft.position, bellambi.position) - 81.4e3)).toBeLessThanOrEqual(KM);
    expect(Math.abs(initialBearing(beecroft.position, bellambi.position) - 8)).toBeLessThan(0.5);
  });

  it('Bellambi radio horizon @3000 ft: 139.2 km', () => {
    const p = rangeProfile(bellambiNoPattern, at(3000), env);
    expect(Math.abs(p.horizonRangeM - 139.2e3)).toBeLessThanOrEqual(KM);
  });

  it('Bellambi null bands from node @3000 ft: 65.5–66.8, 87.8–92.3, 126.6–134.2 km', () => {
    const p = rangeProfile(bellambiNoPattern, at(3000), env);
    const bands = nullBands(p).filter((b) => !b.toHorizon);
    expectBands(bands, [
      [65.5, 66.8],
      [87.8, 92.3],
      [126.6, 134.2],
    ]);
  });

  it('Bellambi Pr @80 km, 3000 ft: −85.8 dBm (free space −90.1 dBm)', () => {
    const r = linkBudget(bellambiNoPattern, at(3000), env, { rangeM: 80e3, bearingDeg: 181 });
    expect(r.limiting).toBe('down');
    expect(Math.abs(r.downDbm - -85.8)).toBeLessThanOrEqual(DB);
    expect(Math.abs(r.freeSpaceDownDbm - -90.1)).toBeLessThanOrEqual(DB);
  });

  it.each([
    [2500, 36.2],
    [3000, 39.6],
    [3500, 42.4],
  ])('Beecroft first loss (omni) @%i ft: %f km', (ft, km) => {
    const fl = firstLoss(rangeProfile(beecroft, at(ft), env));
    expect(fl).not.toBeNull();
    expect(Math.abs(fl! - km * 1e3)).toBeLessThanOrEqual(KM);
  });

  it.each([
    [2500, 52.3],
    [3000, 63.8],
    [3500, 74.3],
  ])('Bellambi horizon down the 155° leg @%i ft: %f km', (ft, km) => {
    const p = legProfile(bellambiNoPattern, at(ft), env, { ...leg, lengthM: 120e3 });
    const hz = horizonX(p);
    expect(hz).not.toBeNull();
    expect(Math.abs(hz! - km * 1e3)).toBeLessThanOrEqual(KM);
  });

  it('Bellambi null bands down the 155° leg @3000 ft: ≈ 7.6–12.8, 50.5–58.5 km', () => {
    const p = legProfile(bellambiNoPattern, at(3000), env, { ...leg, lengthM: 120e3 });
    const bands = nullBands(p).filter((b) => !b.toHorizon);
    expectBands(bands, [
      [7.6, 12.8],
      [50.5, 58.5],
    ]);
  });

  it('Beecroft 14 dBi sector + 2.5 m diversity, first loss ≈ 94 km', () => {
    const node: GroundNode = { ...beecroft, gainDbi: 14, diversitySpacingM: 2.5 };
    const fl = firstLoss(rangeProfile(node, at(3000), env));
    expect(fl).not.toBeNull();
    expect(Math.abs(fl! - 94e3)).toBeLessThanOrEqual(KM);
  });
});

describe('performance', () => {
  it('two 0–200 km profiles in < 50 ms', () => {
    rangeProfile(beecroft, phoenix, env); // warm-up
    const t0 = performance.now();
    rangeProfile(beecroft, phoenix, env);
    rangeProfile(bellambi, phoenix, env);
    const ms = performance.now() - t0;
    console.log(`2 × rangeProfile: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(50);
  });
});

describe('report', () => {
  it('prints computed vs expected', () => {
    const km = (m: number | null) => (m === null ? '—' : (m / 1e3).toFixed(1));
    const bands = (bs: { startX: number; endX: number; toHorizon: boolean }[]) =>
      bs.filter((b) => !b.toHorizon).map((b) => `${km(b.startX)}–${km(b.endX)}`).join(', ');
    const rows: [string, string, string][] = [];
    rows.push([
      'Beecroft↔Bellambi km / °',
      '81.4 / 008',
      `${km(gdist(beecroft.position, bellambi.position))} / ${initialBearing(beecroft.position, bellambi.position).toFixed(1)}`,
    ]);
    const p3 = rangeProfile(bellambiNoPattern, at(3000), env);
    rows.push(['Bellambi horizon 3000 ft', '139.2', km(p3.horizonRangeM)]);
    rows.push(['Bellambi nulls (node) 3000 ft', '65.5–66.8, 87.8–92.3, 126.6–134.2', bands(nullBands(p3))]);
    const r80 = linkBudget(bellambiNoPattern, at(3000), env, { rangeM: 80e3, bearingDeg: 181 });
    rows.push(['Bellambi Pr@80 km (FS)', '−85.8 (−90.1)', `${r80.downDbm.toFixed(1)} (${r80.freeSpaceDownDbm.toFixed(1)})`]);
    rows.push([
      'Beecroft first loss 2500/3000/3500',
      '36.2 / 39.6 / 42.4',
      [2500, 3000, 3500].map((ft) => km(firstLoss(rangeProfile(beecroft, at(ft), env)))).join(' / '),
    ]);
    const L = { ...leg, lengthM: 120e3 };
    rows.push([
      'Bellambi leg horizon 2500/3000/3500',
      '52.3 / 63.8 / 74.3',
      [2500, 3000, 3500].map((ft) => km(horizonX(legProfile(bellambiNoPattern, at(ft), env, L)))).join(' / '),
    ]);
    rows.push(['Bellambi nulls (leg) 3000 ft', '7.6–12.8, 50.5–58.5', bands(nullBands(legProfile(bellambiNoPattern, at(3000), env, L)))]);
    rows.push([
      'Beecroft 14 dBi + 2.5 m div first loss',
      '≈ 94',
      km(firstLoss(rangeProfile({ ...beecroft, gainDbi: 14, diversitySpacingM: 2.5 }, at(3000), env))),
    ]);
    console.table(rows.map(([c, e, a]) => ({ case: c, expected: e, computed: a })));
  });
});
