import highsLoader from 'highs';
import { describe, expect, it } from 'vitest';
import antennas from '../../../public/data/presets/antennas.json';
import mesh from '../../../public/data/presets/mesh.json';
import phy from '../../../public/data/presets/phy.json';
import platforms from '../../../public/data/presets/platforms.json';
import radios from '../../../public/data/presets/radios.json';
import satellite from '../../../public/data/presets/satellite.json';
import { linkRecord } from '../links/linkRecord';
import type { LpSolver } from '../mesh/ideal';
import { gdist } from '../propagation/geo';
import { resolveSea } from '../sea/seaState';
import { analyseScenario, toMeshNode } from './analyse';
import { referenceScenario } from './fixtures/reference';
import { buildLibrary } from './library';

const lib = buildLibrary({ radios, antennas, platforms, phy, mesh, satellite });

describe('preset library', () => {
  it('reads the preset files', () => {
    expect(lib.radios.find((r) => r.id === 'blusdr-90')!.txDbmPerChain).toBe(37);
    expect(lib.platforms.find((p) => p.id === 'usv-2_5m')!.waveBlockage).toBe(true);
    expect(lib.classes.find((c) => c.id === 'video')!.rateBps).toBe(1e6);
    expect(lib.classes.find((c) => c.id === 'video')!.isVideo).toBe(true);
    expect(lib.videoPresets[0]!.label).toBe('H.265, 1 Mbit/s');
    expect(lib.modes).toHaveLength(8);
  });
});

describe('reference scenario (Shane, 16 Dec 2026)', () => {
  const s = referenceScenario(lib);
  const by = (id: string) => s.nodes.find((n) => n.id === id)!;
  it('ship A 20 km east of Beecroft, ship B 100 km further east, UAV at 400 ft midway', () => {
    expect(gdist(by('shipA').position, by('shipB').position)).toBeCloseTo(100e3, -1);
    expect(gdist(by('shipA').position, by('uav').position)).toBeCloseTo(50e3, -1);
    expect(by('uav').antennaHeightM).toBeCloseTo(121.92, 6);
    expect(s.nodes.map((n) => n.sat?.serviceId)).toEqual(['starlink-welfare', 'starlink-welfare', 'velaris']);
  });

  it('analysis equals the modules it chains (link records and allocation)', () => {
    const a = analyseScenario(s, lib);
    const sea = resolveSea({ seaState: s.env.seaState });
    const direct = linkRecord(toMeshNode(by('shipA'), sea), toMeshNode(by('uav'), sea), {
      freqHz: 2.4e9, bandwidthHz: 5e6, kFactor: 4 / 3, pol: 'V', sea, mimoGainDb: lib.mimoGainDb, marginDb: lib.marginDb, modes: lib.modes, numerology: lib.numerology,
    });
    const rec = a.links.find((l) => l.aId === 'shipA' && l.bId === 'uav')!;
    expect(rec.ab.meanPrDbm).toBeCloseTo(direct.ab.meanPrDbm, 12);
    expect(rec.ba.rate.rate95Bps).toBe(direct.ba.rate.rate95Bps);
    expect(a.flows.map((f) => f.demandBps)).toEqual([20e3, 50e3, 1e6]);
    expect(a.allocation.flows.map((f) => f.flow.id)).toEqual(['c2-up', 'c2-down', 'video']);
    expect(a.ideal).toBeNull(); // no solver given
    // Structured-clone safe (the worker posts it to the UI).
    expect(() => structuredClone(a)).not.toThrow();
  });

  it('with the solver: ideal result present', async () => {
    const solver = (await highsLoader()) as unknown as LpSolver;
    const a = analyseScenario(s, lib, solver);
    expect(a.ideal).not.toBeNull();
    expect(a.ideal!.flows.map((f) => f.flow.id)).toEqual(['c2-up', 'c2-down', 'video']);
  });
});
