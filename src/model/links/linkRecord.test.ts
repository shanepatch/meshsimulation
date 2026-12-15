import { describe, expect, it } from 'vitest';
import phyPreset from '../../../public/data/presets/phy.json';
import { linkBudget } from '../propagation/budget';
import { bellambi, env as rpEnv, phoenix } from '../propagation/fixtures/nmp1983';
import { destination } from '../propagation/geo';
import { ftToM } from '../propagation/units';
import type { Numerology, PhyMode } from '../phy/modes';
import { resolveSea } from '../sea/seaState';
import { allLinkRecords, linkRecord } from './linkRecord';
import type { LinkSettings, MeshNode } from './types';

const N: Numerology = {
  dataSubcarriers: phyPreset.numerology.dataSubcarriers.value,
  symbolTimeAtReferenceS: phyPreset.numerology.symbolTimeAtReferenceS.value,
  referenceBandwidthHz: phyPreset.numerology.referenceBandwidthHz.value,
  overheadFraction: phyPreset.numerology.overheadFraction.value,
};
const MODES: PhyMode[] = phyPreset.modes.map((m) => ({ ...m, streams: m.streams as 1 | 2, requiredSnrDb: m.requiredSnrDb.value }));

/** Range Planner §9 settings: 2.4 GHz, k = 4/3, σh = 0.5 m, MIMO 3 dB, no motion, no elevation patterns. */
const rpSettings: LinkSettings = {
  freqHz: rpEnv.freqHz,
  bandwidthHz: 2.5e6,
  kFactor: rpEnv.kFactor,
  pol: 'V',
  sea: { ...resolveSea({ hsM: 0 }), sigmaHM: rpEnv.sigmaHM },
  mimoGainDb: rpEnv.mimoGainDb,
  marginDb: 2,
  modes: MODES,
  numerology: N,
};

const radio = (tx: number) => ({ txDbmPerChain: tx, chains: 2, noiseFigureDb: 7.02 });
const bellambiNode: MeshNode = {
  id: 'bellambi',
  name: 'Bellambi (Range Planner fixture)',
  kind: 'ground',
  position: bellambi.position,
  antennaHeightM: bellambi.antennaAmslM,
  heightSigmaM: 0,
  waveBlockage: false,
  diversitySpacingM: 0,
  radio: radio(bellambi.txDbmPerChain),
  antenna: { type: 'directional', peakGainDbi: 17, horizontalBeamwidthDeg: 30, boresight: { bearingDeg: 181 }, feederLossDb: 1.5 },
  extraLossDb: 0,
  interferenceRiseDb: 0,
  bankLossDb: 0,
};
const phoenixAt = (pos: { lat: number; lon: number }): MeshNode => ({
  id: 'phoenix',
  name: 'Phoenix',
  kind: 'uav',
  position: pos,
  antennaHeightM: ftToM(3000),
  heightSigmaM: 0,
  waveBlockage: false,
  diversitySpacingM: 0,
  radio: radio(phoenix.txDbmPerChain),
  antenna: { type: 'omni', peakGainDbi: phoenix.gainDbi, feederLossDb: phoenix.feederLossDb },
  extraLossDb: phoenix.airframeLossDb,
  interferenceRiseDb: 0,
  bankLossDb: 0,
});

describe('link record reproduces the Range Planner budget (§9 Bellambi case)', () => {
  const air = phoenixAt(destination(bellambi.position, 181, 80e3));
  const r = linkRecord(bellambiNode, air, rpSettings);
  const ref = linkBudget({ ...bellambi, antennaType: 'directional' }, { ...phoenix, altitudeAmslM: ftToM(3000) }, rpEnv, {
    rangeM: r.distanceM,
    bearingDeg: r.bearingAbDeg,
  });

  it('geometry', () => {
    expect(r.distanceM).toBeCloseTo(80e3, 3);
    expect(r.bearingAbDeg).toBeCloseTo(181, 6);
    expect(r.terms.hPatternADb).toBeCloseTo(0, 9);
  });

  it('downlink (Phoenix → Bellambi) equals the copied linkBudget, and the §9 value −85.8 dBm', () => {
    expect(r.ba.meanPrDbm).toBeCloseTo(ref.downDbm, 6);
    expect(r.ab.meanPrDbm).toBeCloseTo(ref.upDbm, 6);
    expect(Math.abs(r.ba.meanPrDbm - -85.8)).toBeLessThan(0.05);
  });

  it('SNR and rate follow from the noise floor: −85.8 dBm − (−103.0 dBm) ≈ 17.2 dB ⇒ 16QAM 2/3', () => {
    expect(r.ba.noiseDbm).toBeCloseTo(-174 + 10 * Math.log10(2.5e6) + 7.02, 9);
    expect(r.ba.meanSnrDb).toBeCloseTo(r.ba.meanPrDbm - r.ba.noiseDbm, 12);
    expect(r.ba.rate.mode95?.id).toBe('16qam23');
    expect(r.ba.usable).toBe(true);
  });
});

describe('link record behaviour', () => {
  it('a tracking antenna points at its peer; a tracked third node moves the beam', () => {
    const air = phoenixAt(destination(bellambi.position, 120, 30e3));
    const tracking: MeshNode = { ...bellambiNode, antenna: { ...bellambiNode.antenna, boresight: { trackPeer: true } } };
    expect(linkRecord(tracking, air, rpSettings).terms.hPatternADb).toBeCloseTo(0, 9);
    const fixed = linkRecord(bellambiNode, air, rpSettings).terms.hPatternADb;
    // 61° off a 30° beam: 12·(61/30)² = 49.6 dB, capped at 17 + 5 = 22 dB (Range Planner side-lobe floor).
    expect(fixed).toBeCloseTo(22, 6);
  });

  it('both directions share the path; Tx power and receiver noise set the difference', () => {
    const air = phoenixAt(destination(bellambi.position, 181, 40e3));
    const r = linkRecord(bellambiNode, air, rpSettings);
    expect(r.ab.meanPrDbm - r.ba.meanPrDbm).toBeCloseTo(bellambi.txDbmPerChain - phoenix.txDbmPerChain, 9);
  });

  it('a USV link in sea state 4 carries heave into a rate distribution', () => {
    const sea = resolveSea({ seaState: 4 });
    const usv: MeshNode = {
      ...bellambiNode,
      id: 'usv',
      kind: 'usv',
      position: destination(bellambi.position, 150, 20e3),
      antennaHeightM: 1.5,
      heightSigmaM: sea.heaveSigmaM,
      minHeightM: 0.3,
      waveBlockage: true,
      radio: radio(30),
      antenna: { type: 'omni', peakGainDbi: 2, verticalBeamwidthDeg: 60, feederLossDb: 0.5 },
    };
    const ship: MeshNode = { ...usv, id: 'ship', kind: 'ship', position: destination(bellambi.position, 150, 30e3), antennaHeightM: 25, heightSigmaM: 0, waveBlockage: false };
    const [rec] = allLinkRecords([usv, ship], { ...rpSettings, sea });
    expect(rec!.terms.pathGainP5Db).toBeLessThan(rec!.terms.pathGainMeanDb);
    expect(rec!.ab.p5SnrDb).toBeLessThan(rec!.ab.meanSnrDb);
    expect(rec!.ab.rate.rate95Bps).toBeLessThanOrEqual(rec!.ab.rate.meanRateBps + 1e-6);
    const total = Object.values(rec!.ab.rate.modeFractions).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1, 9);
  });
});
