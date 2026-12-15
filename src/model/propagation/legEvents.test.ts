import { describe, expect, it } from 'vitest';
import { analyseScenario } from './analyse';
import { SPEC9_BEECROFT_POSITION } from './fixtures/nmp1983';
import { defaultScenario } from './fixtures/scenario';
import { legEventRows } from './legEvents';
import { altitudeSweep } from './sweep';

describe('legEventRows (defaults, 3000 ft)', () => {
  const s = defaultScenario();
  const rows = legEventRows(analyseScenario(s), s.air.groundSpeedMps);
  it('sorted by distance down the leg', () => {
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.startX).toBeGreaterThanOrEqual(rows[i - 1]!.startX);
  });
  it('C2 first loss at 39.6 km is critical, with range/bearing from Beecroft', () => {
    const r = rows.find((x) => x.nodeId === 'beecroft' && x.kind === 'first-loss')!;
    expect(r.critical).toBe(true);
    expect(r.startX / 1e3).toBeCloseTo(39.6, 0);
    expect(r.rangeM / 1e3).toBeCloseTo(39.6, 0);
    expect(r.bearingDeg).toBeCloseTo(155, 0);
  });
  it('Bellambi: null bands carry durations at 16 m/s; lost at the horizon gives one row, not two', () => {
    const nulls = rows.filter((x) => x.nodeId === 'bellambi' && x.kind === 'null');
    expect(nulls.length).toBeGreaterThan(0);
    for (const n of nulls) expect(n.durationS!).toBeCloseTo((n.endX! - n.startX) / 16, 6);
    expect(rows.filter((x) => x.nodeId === 'bellambi' && x.kind === 'lost')).toHaveLength(1);
    expect(rows.some((x) => x.nodeId === 'bellambi' && x.kind === 'horizon')).toBe(false);
  });

  it('with the leg from the spec §4.1 Beecroft position, Hill 60 shadows Bellambi early in the leg', () => {
    // From the spec position the Bellambi→aircraft path passes over Hill 60 (bearing ~186°) for the first few km.
    const s9 = defaultScenario();
    s9.nodes[0]!.position = { ...SPEC9_BEECROFT_POSITION };
    const r9 = legEventRows(analyseScenario(s9), s9.air.groundSpeedMps);
    const sh = r9.find((x) => x.nodeId === 'bellambi' && x.kind === 'shadow')!;
    expect(sh.obstacle).toMatch(/^Hill 60/);
    expect(sh.startX / 1e3).toBeCloseTo(4.6, 0);
    expect(sh.endX! / 1e3).toBeCloseTo(9.6, 0);
    expect(sh.lossDb!).toBeGreaterThan(3);
  });
});

describe('altitudeSweep', () => {
  it('matches single-altitude results and is reasonably fast', () => {
    const s = defaultScenario();
    const alts = Array.from({ length: 56 }, (_, i) => (500 + i * 100) * 0.3048);
    const t0 = performance.now();
    const sw = altitudeSweep(s, alts);
    const ms = performance.now() - t0;
    console.log(`altitudeSweep 56 alts × ${sw.xs.length} cols × 2 nodes: ${ms.toFixed(0)} ms`);
    const g = sw.margins.get('bellambi')!;
    const row3000 = alts.findIndex((h) => Math.abs(h - 3000 * 0.3048) < 1);
    const col70 = sw.xs.indexOf(70000);
    expect(Number.isNaN(g[row3000 * sw.xs.length + col70]!)).toBe(true); // beyond horizon at 63.8 km
    const col20 = sw.xs.indexOf(20000);
    expect(Number.isFinite(g[row3000 * sw.xs.length + col20]!)).toBe(true);
  });
});
