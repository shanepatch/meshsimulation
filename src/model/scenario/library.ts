import type { AntennaParams, RadioParams } from '../links/types';
import type { Numerology, PhyMode } from '../phy/modes';
import { serviceFromPreset, type SatServicePreset } from '../sat/presets';
import type { SatService } from '../sat/backhaul';
import type { NodeRole, ScenarioNode, TrafficClass } from './types';
import type { LatLon } from '../propagation/geo';
import type { NodeKind } from '../links/types';

/**
 * Preset library: the JSON preset files (public/data/presets/*.json, `{value, source}` per field) converted
 * to model values. The caller loads the JSON (fetch in the app, import in tests and headless use).
 */
type V<T> = { value: T; source: string; note?: string; ref?: string };
type Json = Record<string, unknown>;

export interface PresetFiles {
  radios: Json;
  antennas: Json;
  platforms: Json;
  phy: Json;
  mesh: Json;
  satellite: Json;
}

export interface RadioPreset extends RadioParams {
  id: string;
  name: string;
}
export interface AntennaPreset extends AntennaParams {
  id: string;
  name: string;
}
export interface PlatformPreset {
  id: string;
  name: string;
  kind: NodeKind;
  radioId: string;
  antennaId: string;
  antennaHeightM?: number;
  minHeightM?: number;
  heightSigmaM: number;
  waveBlockage: boolean;
  feederLossDb: number;
  extraLossDb: number;
  trackPeer: boolean;
  /** UAV performance (M6): cruise speed, endurance and range as published, VTOL vertical speed. */
  cruiseSpeedMps?: number;
  enduranceS?: number;
  maxRangeM?: number;
  verticalSpeedMps?: number;
}
export interface MissionDefaults {
  deckAltM: number;
  cruiseAltM: number;
  hoverAltM: number;
  delivery: 'hover' | 'land';
  holdS: number;
  turnRateDegS: number;
  stepS: number;
  landingReserveFraction: number;
  seed: number;
}
export interface VideoPreset {
  id: string;
  label: string;
  rateBps: number;
}

export interface Library {
  radios: RadioPreset[];
  antennas: AntennaPreset[];
  platforms: PlatformPreset[];
  modes: PhyMode[];
  numerology: Numerology;
  marginDb: number;
  mimoGainDb: number;
  mac: { eta0: number; deltaPerNode: number; etaFloor: number; schedulingFactor: number; slotDelayS: number; interferenceMarginDb: number };
  classes: TrafficClass[];
  videoPresets: VideoPreset[];
  requirements: { c2MarginFactor: number; c2RoundTripLimitS: number; failsafeTimeoutS: number; failsafeMarginS: number; videoMinBps: number };
  services: SatService[];
  internetDelayS: number;
  defaultPolicy: 'meshPreferred' | 'satPreferred' | 'both';
  missionDefaults: MissionDefaults;
}

const v = <T>(x: unknown): T => (x as V<T>).value;
/** `{value}` field, a bare value, or the default when absent or null. */
const vOr = <T>(x: unknown, d: T): T => {
  if (x === undefined || x === null) return d;
  if (typeof x === 'object' && 'value' in (x as object)) return ((x as V<T>).value ?? d) as T;
  return x as T;
};

export function buildLibrary(f: PresetFiles): Library {
  const radios = (f.radios.radios as Json[]).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    txDbmPerChain: v<number>(r.txDbmPerChain),
    chains: v<number>(r.chains),
    noiseFigureDb: v<number>(r.noiseFigureDb),
  }));
  const antennas = (f.antennas.antennas as Json[]).map((a) => ({
    id: a.id as string,
    name: a.name as string,
    type: a.type as 'omni' | 'directional',
    peakGainDbi: v<number>(a.peakGainDbi),
    horizontalBeamwidthDeg: vOr<number | undefined>(a.horizontalBeamwidthDeg, undefined),
    verticalBeamwidthDeg: vOr<number | null>(a.verticalBeamwidthDeg, null),
    floorDbi: vOr<number | undefined>(a.floorDbi, undefined),
    feederLossDb: 0,
  }));
  const platforms = (f.platforms.platforms as Json[]).map((p) => ({
    id: p.id as string,
    name: p.name as string,
    kind: p.kind as NodeKind,
    radioId: p.radio as string,
    antennaId: p.antenna as string,
    antennaHeightM: vOr<number | undefined>(p.antennaHeightM, undefined),
    minHeightM: vOr<number | undefined>(p.minAntennaHeightM, undefined),
    heightSigmaM: vOr<number>(p.altitudeHoldSigmaM, 0),
    waveBlockage: vOr<boolean>(p.waveBlockage, false),
    feederLossDb: vOr<number>(p.feederLossDb, 0),
    extraLossDb: vOr<number>(p.airframeLossDb, 0),
    trackPeer: !!p.trackPeer,
    cruiseSpeedMps: vOr<number | undefined>(p.cruiseSpeedMps, undefined),
    enduranceS: vOr<number | undefined>(p.enduranceS, undefined),
    maxRangeM: vOr<number | undefined>(p.maxRangeM, undefined),
    verticalSpeedMps: vOr<number | undefined>(p.verticalSpeedMps, undefined),
  }));
  const phy = f.phy;
  const num = phy.numerology as Json;
  const modes = (phy.modes as Json[]).map((m) => ({
    id: m.id as string,
    label: m.label as string,
    bitsTimesCodeRate: m.bitsTimesCodeRate as number,
    streams: m.streams as 1 | 2,
    requiredSnrDb: v<number>(m.requiredSnrDb),
  }));
  const mesh = f.mesh;
  const mac = mesh.mac as Json;
  const req = mesh.requirements as Json;
  const classes = (mesh.classes as Json[]).map((c) => ({
    id: c.id as string,
    label: c.label as string,
    priority: c.priority as number,
    isC2: !!c.isC2,
    isVideo: !!c.isVideo,
    rateBps: v<number>(c.rateBps),
    packetBytes: v<number>(c.packetBytes),
  }));
  const videoPresets = ((mesh.videoPresets as Json[] | undefined) ?? []).map((p) => ({ id: p.id as string, label: p.label as string, rateBps: v<number>(p.rateBps) }));
  const sat = f.satellite;
  const mi = (mesh.mission ?? {}) as Json;
  const missionDefaults: MissionDefaults = {
    deckAltM: vOr(mi.deckAltM, 9.144),
    cruiseAltM: vOr(mi.cruiseAltM, 121.92),
    hoverAltM: vOr(mi.hoverAltM, 60.96),
    delivery: vOr<'hover' | 'land'>(mi.delivery, 'hover'),
    holdS: vOr(mi.holdS, 300),
    turnRateDegS: vOr(mi.turnRateDegS, 3),
    stepS: vOr(mi.stepS, 5),
    landingReserveFraction: vOr(mi.landingReserveFraction, 0.3),
    seed: vOr(mi.seed, 1),
  };
  return {
    missionDefaults,
    radios,
    antennas,
    platforms,
    modes,
    numerology: {
      dataSubcarriers: v<number>(num.dataSubcarriers),
      symbolTimeAtReferenceS: v<number>(num.symbolTimeAtReferenceS),
      referenceBandwidthHz: v<number>(num.referenceBandwidthHz),
      overheadFraction: v<number>(num.overheadFraction),
    },
    marginDb: v<number>(phy.hysteresisMarginDb),
    mimoGainDb: v<number>(phy.mimoCombiningGainDb),
    mac: {
      eta0: v<number>(mac.eta0),
      deltaPerNode: v<number>(mac.deltaPerNode),
      etaFloor: v<number>(mac.etaFloor),
      schedulingFactor: v<number>(mac.schedulingFactor),
      slotDelayS: v<number>(mac.slotDelayS),
      interferenceMarginDb: v<number>(mac.interferenceMarginDb),
    },
    classes,
    videoPresets,
    requirements: {
      c2MarginFactor: v<number>(req.c2MarginFactor),
      c2RoundTripLimitS: v<number>(req.c2RoundTripLimitS),
      failsafeTimeoutS: v<number>(req.failsafeTimeoutS),
      failsafeMarginS: v<number>(req.failsafeMarginS),
      videoMinBps: v<number>(req.videoMinBps),
    },
    services: (sat.services as unknown as SatServicePreset[]).map(serviceFromPreset),
    internetDelayS: v<number>((sat.network as Json).internetDelayS),
    defaultPolicy: v<'meshPreferred'>((sat.network as Json).defaultPolicy),
  };
}

/** A node built from a platform preset at a position (height from the preset, or given). */
export function nodeFromPlatform(
  lib: Library,
  platformId: string,
  o: { id: string; name: string; position: LatLon; role?: NodeRole; antennaHeightM?: number; headingDeg?: number },
): ScenarioNode {
  const p = lib.platforms.find((x) => x.id === platformId);
  if (!p) throw new Error(`Unknown platform ${platformId}`);
  const radio = lib.radios.find((x) => x.id === p.radioId);
  const ant = lib.antennas.find((x) => x.id === p.antennaId);
  if (!radio || !ant) throw new Error(`Platform ${platformId}: radio or antenna preset missing`);
  const h = o.antennaHeightM ?? p.antennaHeightM;
  if (h === undefined) throw new Error(`Platform ${platformId} has no default height: give antennaHeightM`);
  const { id: _r, name: _rn, ...radioParams } = radio;
  const { id: _a, name: _an, ...antParams } = ant;
  return {
    id: o.id,
    name: o.name,
    kind: p.kind,
    role: o.role ?? 'relay',
    platformId,
    position: o.position,
    antennaHeightM: h,
    heightSigmaM: p.heightSigmaM,
    // USV heave σ comes from the sea state at analysis time (0.25·Hs, §4.3).
    heaveFromSea: p.kind === 'usv',
    ...(p.minHeightM !== undefined ? { minHeightM: p.minHeightM } : {}),
    waveBlockage: p.waveBlockage,
    diversitySpacingM: 0,
    radioId: radio.id,
    radio: radioParams,
    antennaId: ant.id,
    antenna: { ...antParams, feederLossDb: p.feederLossDb, ...(ant.type === 'directional' ? { boresight: p.trackPeer ? { trackPeer: true as const } : { bearingDeg: 0 } } : {}) },
    extraLossDb: p.extraLossDb,
    interferenceRiseDb: 0,
    bankLossDb: 0,
    headingDeg: 0,
  };
}
