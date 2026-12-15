import { describe, expect, it } from 'vitest';
import meshPreset from '../../../public/data/presets/mesh.json';
import phyPreset from '../../../public/data/presets/phy.json';
import { allLinkRecords } from '../links/linkRecord';
import type { LinkSettings, MeshNode } from '../links/types';
import { destination } from '../propagation/geo';
import { ftToM } from '../propagation/units';
import { resolveSea } from '../sea/seaState';
import { allocate } from './allocate';
import { meshFromLinks } from './fromLinks';
import type { Flow, MacParams } from './types';

const modes = phyPreset.modes.map((m) => ({ ...m, streams: m.streams as 1 | 2, requiredSnrDb: m.requiredSnrDb.value }));
const settings: LinkSettings = {
  freqHz: 2.4e9,
  bandwidthHz: 2.5e6,
  kFactor: 4 / 3,
  pol: 'V',
  sea: resolveSea({ seaState: 3 }),
  mimoGainDb: 3,
  marginDb: 2,
  modes,
  numerology: {
    dataSubcarriers: 52,
    symbolTimeAtReferenceS: 4e-6,
    referenceBandwidthHz: 20e6,
    overheadFraction: phyPreset.numerology.overheadFraction.value,
  },
};
const P: MacParams = {
  eta0: meshPreset.mac.eta0.value,
  deltaPerNode: meshPreset.mac.deltaPerNode.value,
  etaFloor: meshPreset.mac.etaFloor.value,
  schedulingFactor: meshPreset.mac.schedulingFactor.value,
  slotDelayS: meshPreset.mac.slotDelayS.value,
};

const origin = { lat: -34.5, lon: 151.5 };
const base = {
  heightSigmaM: 0,
  waveBlockage: false,
  diversitySpacingM: 0,
  radio: { txDbmPerChain: 30, chains: 2, noiseFigureDb: 7.02 },
  extraLossDb: 0,
  interferenceRiseDb: 0,
  bankLossDb: 0,
};
const ship = (id: string, km: number): MeshNode => ({
  ...base,
  id,
  name: id,
  kind: 'ship',
  position: destination(origin, 90, km * 1e3),
  antennaHeightM: 25,
  antenna: { type: 'omni', peakGainDbi: 6, feederLossDb: 1.5 },
});
const uav: MeshNode = {
  ...base,
  id: 'uav',
  name: 'uav',
  kind: 'uav',
  position: destination(origin, 90, 45e3),
  antennaHeightM: ftToM(400),
  heightSigmaM: 5,
  antenna: { type: 'omni', peakGainDbi: 2, verticalBeamwidthDeg: 60, feederLossDb: 0.5 },
  extraLossDb: 2,
};

describe('mesh network from link records (§6.2–6.3)', () => {
  const nodes = [ship('shipA', 0), uav, ship('shipB', 90)];
  const recs = allLinkRecords(nodes, settings);
  const net = meshFromLinks(nodes.map((n) => n.id), recs, 3, meshPreset.mac.interferenceMarginDb.value);

  it('ships 90 km apart (beyond their 41 km mutual horizon) have no link and do not hear each other', () => {
    expect(net.links.has('shipA>shipB')).toBe(false);
    expect(net.hears('shipA', 'shipB')).toBe(false);
  });

  it('every usable link is also within interference range', () => {
    for (const l of net.links.values()) expect(net.hears(l.tx, l.rx)).toBe(true);
  });

  it('C2 from ship A to the UAV relays nothing and has margin; ship A ↔ ship B relays through the UAV', () => {
    const flows: Flow[] = [
      { id: 'up', src: 'shipA', dst: 'uav', demandBps: 20_000, priority: 1, isC2: true, packetBytes: 64 },
      { id: 'a2b', src: 'shipA', dst: 'shipB', demandBps: 10_000, priority: 2, packetBytes: 128 },
    ];
    const a = allocate(net, flows, P);
    expect(a.flows[0]!.route?.nodes).toEqual(['shipA', 'uav']);
    expect(a.flows[0]!.demandMet).toBe(true);
    expect(a.c2Margin).toBeGreaterThan(2);
    expect(a.flows[1]!.route?.nodes).toEqual(['shipA', 'uav', 'shipB']);
    expect(a.nodes.find((n) => n.id === 'uav')!.relays).toEqual(['a2b']);
  });
});
