import { describe, expect, it } from 'vitest';
import { analyseScenario, legToPoint } from './analyse';
import { nodeCoverage } from './coverage';
import { firstLoss } from './events';
import { bellambi, env, phoenix } from './fixtures/nmp1983';
import { defaultScenario } from './fixtures/scenario';
import { rangeAtX, rangeProfile } from './profile';
import { destination } from './geo';

describe('pattern offset', () => {
  it('offset 0 equals base; offset shortens first loss', () => {
    const p = rangeProfile(bellambi, phoenix, env, { bearingDeg: 181 });
    const base = firstLoss(p)!;
    expect(firstLoss(p, 0)).toBe(base);
    expect(firstLoss(p, 6)!).toBeLessThan(base);
  });
});

describe('nodeCoverage', () => {
  it('omni is one full sector', () => {
    const c = nodeCoverage({ ...bellambi, antennaType: 'omni' }, phoenix, env);
    expect(c.full).toBe(true);
    expect(c.sectors).toHaveLength(1);
  });
  it('directional sector spans where pattern loss < 10 dB (±27.4° for 30° beamwidth)', () => {
    const c = nodeCoverage(bellambi, phoenix, env);
    expect(c.full).toBe(false);
    const width = c.sectors.length * 2;
    expect(width).toBeGreaterThanOrEqual(52);
    expect(width).toBeLessThanOrEqual(56);
    for (const s of c.sectors) expect(s.patternLossDb).toBeLessThan(10);
  });
  it('off-boresight continuous range is shorter', () => {
    const c = nodeCoverage(bellambi, phoenix, env);
    const centre = c.sectors.reduce((a, b) => (a.patternLossDb < b.patternLossDb ? a : b));
    const edge = c.sectors.reduce((a, b) => (a.patternLossDb > b.patternLossDb ? a : b));
    expect(edge.events.firstLossX!).toBeLessThanOrEqual(centre.events.firstLossX!);
  });
});

describe('analyseScenario', () => {
  it('defaults: leg starts at the C2 node, 75 km on 155°', () => {
    const s = defaultScenario();
    const a = analyseScenario(s);
    expect(a.c2?.node.id).toBe('beecroft');
    expect(a.leg.start).toEqual(s.nodes[0]!.position);
    expect(a.nodes).toHaveLength(2);
    expect(a.c2!.legEvents.firstLossX! / 1e3).toBeCloseTo(39.6, 0);
  });
  it('legToPoint inverts destination', () => {
    const s = { lat: -35, lon: 150.8 };
    const r = legToPoint(s, destination(s, 155, 75e3));
    expect(r.bearingDeg).toBeCloseTo(155, 6);
    expect(r.lengthM).toBeCloseTo(75e3, 2);
  });
  it('full analysis is fast (< 50 ms)', () => {
    const s = defaultScenario();
    analyseScenario(s);
    const t0 = performance.now();
    analyseScenario(s);
    const ms = performance.now() - t0;
    console.log(`analyseScenario: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(50);
  });
});

describe('lostX', () => {
  it('Beecroft omni @3000 ft: link budget runs out before the horizon', () => {
    const c = nodeCoverage(defaultScenario().nodes[0]!, phoenix, env);
    const { lostX, usableLimitX, firstLossX, horizonX } = c.events;
    expect(lostX).not.toBeNull();
    expect(lostX!).toBeGreaterThanOrEqual(usableLimitX!);
    expect(lostX!).toBeGreaterThan(firstLossX!);
    expect(lostX!).toBeLessThan(horizonX!);
  });
  it('Bellambi down the leg @3000 ft: link lost at the radio horizon', () => {
    const a = analyseScenario(defaultScenario());
    const bel = a.nodes.find((n) => n.node.id === 'bellambi')!;
    expect(bel.legEvents.lostX).not.toBeNull();
    expect(Math.abs(bel.legEvents.lostX! - bel.legEvents.horizonX!)).toBeLessThan(200);
  });
  it('Bellambi range from node where lost down the leg @3000 ft = radio horizon 139.2 km', () => {
    const a = analyseScenario(defaultScenario());
    const bel = a.nodes.find((n) => n.node.id === 'bellambi')!;
    expect(Math.abs(rangeAtX(bel.leg, bel.legEvents.lostX!)! - 139.2e3)).toBeLessThanOrEqual(500);
  });
});
