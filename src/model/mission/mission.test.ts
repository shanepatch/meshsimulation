import { describe, expect, it } from 'vitest';
import antennas from '../../../public/data/presets/antennas.json';
import mesh from '../../../public/data/presets/mesh.json';
import phy from '../../../public/data/presets/phy.json';
import platforms from '../../../public/data/presets/platforms.json';
import radios from '../../../public/data/presets/radios.json';
import satellite from '../../../public/data/presets/satellite.json';
import { destination, gdist } from '../propagation/geo';
import { referenceMission } from '../scenario/fixtures/reference';
import { buildLibrary } from '../scenario/library';
import type { Scenario } from '../scenario/types';
import { logisticsPlan, steadyPosition } from './logistics';
import { mulberry32 } from './random';
import { analyseAt, defaultSnapshotTime, drawOutages, enduranceCheck, missionPlan, nodePositionAt, runMission, scenarioAt } from './run';
import { applySweepParam, runSweep, sweepValues } from './sweep';
import { analyseScenario } from '../scenario/analyse';
import { referenceScenario } from '../scenario/fixtures/reference';
import { sampleTrack, steadyTrack, type Track } from './track';

const lib = buildLibrary({ radios, antennas, platforms, phy, mesh, satellite } as never);
const O = { lat: -35, lon: 151 };

describe('seeded random (M6)', () => {
  it('is reproducible and roughly uniform', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const xs = Array.from({ length: 20000 }, () => a());
    expect(xs.slice(0, 5)).toEqual(Array.from({ length: 5 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    expect(Math.abs(mean - 0.5)).toBeLessThan(0.01); // σ of the mean ≈ 0.002
    expect(mulberry32(43)()).not.toBe(mulberry32(42)());
  });
});

describe('tracks (M6)', () => {
  const b = destination(O, 90, 16e3);
  const c = destination(b, 180, 16e3);
  const tr: Track = { points: [{ tS: 0, ...O, altM: 100 }, { tS: 1000, ...b, altM: 200 }, { tS: 2000, ...c, altM: 200 }] };

  it('interpolates position, height, heading and speed', () => {
    const s = sampleTrack(tr, 250);
    expect(gdist(O, s.position)).toBeCloseTo(4000, 3);
    expect(s.altM).toBeCloseTo(125, 9);
    expect(s.headingDeg).toBeCloseTo(90, 1);
    expect(s.speedMps).toBeCloseTo(16, 6);
  });

  it('holds position before the start and after the end', () => {
    expect(sampleTrack(tr, -10).position).toEqual(O);
    const e = sampleTrack(tr, 5000);
    expect(e.position.lat).toBeCloseTo(c.lat, 12);
    expect(e.speedMps).toBe(0);
  });

  it('banks in a coordinated turn: atan(V·ω/g), held |Δψ|/ω centred on the vertex', () => {
    // Hand check: V = 16 m/s, ω = 3°/s = 0.0523599 rad/s, g = 9.80665 → tan φ = 0.085424 → φ = 4.882°.
    // Right turn 90° → 180° (Δψ = +90°) lasts 30 s: from t = 985 s to 1015 s.
    expect(sampleTrack(tr, 1000).bankDeg).toBeCloseTo(4.882, 2);
    expect(sampleTrack(tr, 1014).bankDeg).toBeCloseTo(4.882, 2);
    expect(sampleTrack(tr, 1016).bankDeg).toBe(0);
    expect(sampleTrack(tr, 500).bankDeg).toBe(0);
    // Left turn: negative bank.
    const left: Track = { points: [tr.points[0]!, tr.points[1]!, { tS: 2000, ...destination(b, 0, 16e3), altM: 200 }] };
    expect(sampleTrack(left, 1000).bankDeg).toBeCloseTo(-4.882, 2);
  });

  it('steady track moves at constant speed', () => {
    const s = steadyTrack(O, 25, 45, 5, 3600);
    expect(gdist(O, sampleTrack(s, 1800).position)).toBeCloseTo(9000, 3);
  });
});

describe('logistics mission template (M6, SPEC §7.1)', () => {
  const A = destination(O, 90, 20e3);
  const B = destination(A, 90, 100e3);
  const p = { cruiseAltM: 121.92, deckAltM: 9.144, delivery: 'hover' as const, hoverAltM: 60.96, holdS: 300, cruiseSpeedMps: 16, verticalSpeedMps: 2.5, returnToLaunch: true };

  it('phases and durations for stationary ships (hand check)', () => {
    const plan = logisticsPlan(p, () => A, () => B);
    // climb 112.776/2.5 = 45.1104 s; cruise 100 km/16 = 6250 s; descend 60.96/2.5 = 24.384 s; hold 300 s;
    // climb 24.384 s; return 6250 s; land 45.1104 s → 12,938.9888 s, 200 km.
    expect(plan.phases.map((x) => x.name)).toEqual([
      'Climb from launch deck',
      'Cruise to receiving ship',
      'Descend to hover',
      'Hover: lower the load',
      'Climb',
      'Return to launch ship',
      'Land on launch deck',
    ]);
    const d = plan.phases.map((x) => x.t1 - x.t0);
    [45.1104, 6250, 24.384, 300, 24.384, 6250, 45.1104].forEach((v, i) => expect(d[i]).toBeCloseTo(v, 3));
    expect(plan.durationS).toBeCloseTo(12938.9888, 3);
    expect(plan.distanceM).toBeCloseTo(200e3, 0);
    expect(sampleTrack(plan.track, 3000).altM).toBeCloseTo(121.92, 9);
    expect(sampleTrack(plan.track, 6400).altM).toBeCloseTo(60.96, 9);
  });

  it('lands on the deck when delivery = land', () => {
    const plan = logisticsPlan({ ...p, delivery: 'land' }, () => A, () => B);
    expect(plan.phases[2]!.name).toBe('Descend to deck');
    expect(plan.phases[2]!.t1 - plan.phases[2]!.t0).toBeCloseTo(45.1104, 3);
  });

  it('intercepts a receiving ship steaming away (hand check)', () => {
    // Ship B steams east at 5 m/s. Cruise starts at 45.1104 s with B at 100 km + 225.552 m:
    // closing at 11 m/s → 100,225.552/11 = 9,111.414 s (flat). The ship's 90° great circle drifts off the
    // UAV's line by ~2 m over the run, so allow ±0.5 s.
    const plan = logisticsPlan(p, () => A, steadyPosition(B, 90, 5));
    const c = plan.phases[1]!;
    expect(Math.abs(c.t1 - c.t0 - 9111.414)).toBeLessThan(0.5);
    // During the hold the UAV follows the ship.
    const h = plan.phases[3]!;
    const mid = (h.t0 + h.t1) / 2;
    expect(gdist(sampleTrack(plan.track, mid).position, steadyPosition(B, 90, 5)(mid))).toBeLessThan(1);
  });

  it('endurance check uses the landing reserve (30 % → 4.2 h, 238 km)', () => {
    const m = referenceMission(lib).mission!;
    const ok = enduranceCheck(m, logisticsPlan(p, () => A, () => B));
    expect(ok.usableEnduranceS).toBeCloseTo(15120, 6);
    expect(ok.usableRangeM).toBeCloseTo(238e3, 3);
    expect(ok.ok).toBe(true);
    const far = logisticsPlan(p, () => A, () => destination(A, 90, 130e3));
    const bad = enduranceCheck(m, far);
    expect(bad.ok).toBe(false);
    expect(bad.messages.some((x) => x.includes('usable range'))).toBe(true);
  });
});

describe('LEO handover outages (M6, assumed Poisson model)', () => {
  const s = referenceMission(lib);
  it('are reproducible from the seed', () => {
    expect(drawOutages(s, 36000, 7)).toEqual(drawOutages(s, 36000, 7));
    expect(drawOutages(s, 36000, 7)).not.toEqual(drawOutages(s, 36000, 8));
  });
  it('match the preset rate and mean duration over a long run', () => {
    const svc = s.satellite.services.find((x) => x.id === 'starlink-welfare')!;
    const hours = 2000;
    const o = drawOutages(s, hours * 3600, 3).filter((x) => x.nodeId === 'shipA');
    // Expected count = rate × time; σ = √count (Poisson) ≈ 89 at 8,000 → allow 4σ.
    expect(Math.abs(o.length - svc.outagesPerHour! * hours)).toBeLessThan(4 * Math.sqrt(svc.outagesPerHour! * hours));
    const mean = o.reduce((a, x) => a + (x.t1 - x.t0), 0) / o.length;
    expect(Math.abs(mean - svc.outageMeanS!)).toBeLessThan(0.1);
    // Only LEO attachments: the UAV's Velaris (GEO) never has handover outages.
    expect(drawOutages(s, 36000, 3).some((x) => x.nodeId === 'uav')).toBe(false);
  });
});

describe('time stepping (M6)', () => {
  const s = referenceMission(lib);
  const r = runMission(s, lib);

  it('steps through the whole mission at the default 5 s', () => {
    expect(r.summary.stepS).toBe(5);
    expect(r.steps[0]!.tS).toBe(0);
    expect(r.steps[r.steps.length - 1]!.tS).toBeCloseTo(r.plan.durationS, 6);
    expect(r.steps.length).toBe(Math.floor(r.plan.durationS / 5) + 2);
    expect(r.stopped).toBe(false);
  });

  it('is reproducible for a given seed', () => {
    const again = runMission(s, lib);
    expect(again.steps.map((x) => x.c2Margin)).toEqual(r.steps.map((x) => x.c2Margin));
    expect(again.outages).toEqual(r.outages);
  });

  it('caches unchanged links (the stationary ship pair)', () => {
    // 3 pairs per step; ship A ↔ ship B never moves → one miss, every other step a hit.
    expect(r.summary.linkCache.hits).toBeGreaterThanOrEqual(r.steps.length - 1);
  });

  it('puts the UAV on the launch deck at t = 0 and over ship B in the hover', () => {
    const shipA = s.nodes.find((n) => n.id === 'shipA')!;
    const shipB = s.nodes.find((n) => n.id === 'shipB')!;
    expect(gdist(r.steps[0]!.uav.position, shipA.position)).toBeLessThan(1);
    expect(r.steps[0]!.uav.altM).toBeCloseTo(9.144, 6);
    const hover = r.steps.filter((x) => x.phase === 'Hover: lower the load');
    expect(hover.length).toBeGreaterThan(50);
    for (const h of hover) {
      expect(h.uav.altM).toBeCloseTo(60.96, 6);
      expect(gdist(h.uav.position, shipB.position)).toBeLessThan(1);
    }
  });

  it('agrees with the static analysis at the same moment (midpoint snapshot)', () => {
    // 50 km from ship A on the outbound cruise: t = 45.1104 + 50,000/16 s.
    const t = 45.1104 + 50e3 / 16;
    const at = scenarioAt(s, r.plan, t, []);
    const uav = at.scenario.nodes.find((n) => n.id === 'uav')!;
    expect(gdist(uav.position, s.nodes.find((n) => n.id === 'shipA')!.position)).toBeCloseTo(50e3, 0);
    expect(uav.antennaHeightM).toBeCloseTo(121.92, 6);
  });

  it('summarises requirement compliance by phase', () => {
    const sm = r.summary;
    expect(sm.phases.reduce((a, p) => a + p.steps, 0)).toBe(r.steps.length);
    expect(sm.fractionC2Met).toBeGreaterThan(0);
    expect(sm.fractionC2Met).toBeLessThanOrEqual(1);
    expect(sm.c2OnBackhaulS).toBeGreaterThan(0); // mid-leg C2 goes via Velaris (M5 snapshot)
    expect(sm.endurance.ok).toBe(true);
  });

  it('a C2 step fails only through a recorded cause', () => {
    for (const st of r.steps.filter((x) => !x.c2Met)) {
      expect(st.flags.some((f) => ['unroutable', 'c2-margin', 'c2-round-trip', 'failsafe'].includes(f.kind))).toBe(true);
    }
  });

  it('stops on request and reports progress', () => {
    let calls = 0;
    let last = 0;
    const part = runMission(s, lib, { stepS: 60, shouldStop: () => calls >= 10, onProgress: (f) => ((calls += 1), (last = f)) });
    expect(part.stopped).toBe(true);
    expect(part.steps.length).toBe(10);
    expect(last).toBeLessThan(1);
    const full = runMission(s, lib, { stepS: 600, onProgress: (f) => (last = f) });
    expect(last).toBe(1);
    expect(full.summary.stepS).toBe(600);
  });

  it('moves ships with a velocity and feeds UAV bank into the satellite attachment', () => {
    const ship = { ...s.nodes[1]!, velocity: { courseDeg: 0, speedMps: 5 } };
    expect(gdist(nodePositionAt(ship, 100), ship.position)).toBeCloseTo(500, 3);
    // A dog-leg track forces a turn; the UAV's satellite attachment gets the bank angle.
    const sc: Scenario = { ...s };
    const p0 = s.nodes[0]!.position;
    const p1 = destination(p0, 90, 16e3);
    const p2 = destination(p1, 180, 16e3);
    const plan = { ...missionPlan(sc), track: { points: [{ tS: 0, ...p0, altM: 120 }, { tS: 1000, ...p1, altM: 120 }, { tS: 2000, ...p2, altM: 120 }] } };
    const at = scenarioAt(sc, plan, 1000, []);
    expect(at.scenario.nodes.find((n) => n.id === 'uav')!.sat!.bankDeg).toBeCloseTo(4.882, 2);
  });

  it('removes a node’s satellite during its outage', () => {
    const at = scenarioAt(s, r.plan, 100, [{ nodeId: 'shipA', serviceId: 'starlink-welfare', t0: 90, t1: 110 }]);
    expect(at.satOutage).toEqual(['shipA']);
    expect(at.scenario.nodes.find((n) => n.id === 'shipA')!.sat).toBeUndefined();
  });
});

describe('moment analysis (M6)', () => {
  it('defaults to the outbound cruise midpoint and reproduces the M5 midpoint snapshot', () => {
    const s = referenceMission(lib);
    const m = analyseAt(s, lib);
    expect(m.timeS).toBeCloseTo(defaultSnapshotTime(missionPlan(s)), 9);
    expect(m.phase).toBe('Cruise to receiving ship');
    const snap = analyseScenario({ ...referenceScenario(lib), ideal: false }, lib);
    expect(m.analysis.allocation.c2Margin).toBeCloseTo(snap.allocation.c2Margin, 6);
    const v = (a: typeof snap) => a.allocation.flows.find((f) => f.flow.id === 'video')!.deliveredBps;
    expect(v(m.analysis)).toBeCloseTo(v(snap), 3);
  });
  it('passes a scenario without a mission straight through', () => {
    const s = referenceScenario(lib);
    const m = analyseAt({ ...s, ideal: false }, lib, 123);
    expect(m.timeS).toBeNull();
    expect(m.scenario.nodes[2]!.position).toEqual(s.nodes[2]!.position);
  });
});

describe('parameter sweeps (M6, SPEC §7)', () => {
  const s = referenceMission(lib);
  it('spaces values evenly, integers without duplicates', () => {
    expect(sweepValues(0, 10, 3)).toEqual([0, 5, 10]);
    expect(sweepValues(0, 3, 6, true)).toEqual([0, 1, 2, 3]);
    expect(sweepValues(7, 9, 1)).toEqual([7]);
  });
  it('applies inputs to a copy', () => {
    const c = applySweepParam(s, { kind: 'cruiseAlt' }, 300);
    expect(c.mission!.cruiseAltM).toBe(300);
    expect(s.mission!.cruiseAltM).toBeCloseTo(121.92, 9);
    const far = applySweepParam(s, { kind: 'receiveDistance' }, 80e3);
    expect(gdist(far.nodes[0]!.position, far.nodes[1]!.position)).toBeCloseTo(80e3, 0);
    expect(() => applySweepParam(s, { kind: 'seaState' }, 2.5)).toThrow();
    expect(applySweepParam(s, { kind: 'nodeHeight', nodeId: 'shipA' }, 40).nodes[0]!.antennaHeightM).toBe(40);
  });
  it('runs a 2-D grid with one seed, reproducibly, and stops on request', () => {
    const x = { param: { kind: 'cruiseAlt' as const }, values: [121.92, 300] };
    const y = { param: { kind: 'kFactor' as const }, values: [1, 4 / 3] };
    const r = runSweep(s, lib, x, y, { stepS: 300 });
    expect(r.cells.length).toBe(4);
    expect(r.cells.map((c) => [c.x, c.y])).toEqual([[121.92, 1], [300, 1], [121.92, 4 / 3], [300, 4 / 3]]);
    expect(r.cells.every((c) => c.summary && c.summary.stepS === 300)).toBe(true);
    // The cell at the scenario's own inputs equals a plain run at the same step.
    const own = runMission(s, lib, { stepS: 300 }).summary;
    expect(r.cells[2]!.summary!.minC2Margin).toBe(own.minC2Margin);
    expect(r.cells[2]!.summary!.fractionC2Met).toBe(own.fractionC2Met);
    let n = 0;
    const part = runSweep(s, lib, x, y, { stepS: 300, shouldStop: () => n++ >= 1 });
    expect(part.stopped).toBe(true);
    expect(part.cells.length).toBe(1);
  });
});
