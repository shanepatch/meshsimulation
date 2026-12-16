import type { Polarisation } from '../link/twoRayDetailed';
import type { AntennaParams, NodeKind, RadioParams } from '../links/types';
import type { SatPolicy } from '../mesh/allocate';
import type { Requirements } from '../mesh/requirements';
import type { MacParams } from '../mesh/types';
import type { LatLon } from '../propagation/geo';
import type { DouglasSeaState } from '../sea/seaState';
import type { MaskSector } from '../sat/geometry';
import type { SatService } from '../sat/backhaul';

/**
 * A scenario (SPEC §7): everything one analysis needs, as plain JSON-safe data in SI units.
 * M5 analyses one moment in time; tracks and time stepping arrive in M6.
 */
export type NodeRole = 'c2' | 'relay' | 'endpoint';

export interface SatAttachmentSpec {
  serviceId: string;
  bankDeg?: number;
  bodyMaskDeg?: number;
  masks?: MaskSector[];
}

export interface ScenarioNode {
  id: string;
  name: string;
  kind: NodeKind;
  role: NodeRole;
  /** Preset the node was made from (informational). */
  platformId?: string;
  position: LatLon;
  /** AMSL for ground stations and UAVs, above the waterline for ships and USVs (m). */
  antennaHeightM: number;
  /** σ of vertical motion (m): UAV altitude hold. Ignored when `heaveFromSea`. */
  heightSigmaM: number;
  /** USV: heave σ = the sea state's heave (0.25·Hs, SPEC §4.3). */
  heaveFromSea: boolean;
  minHeightM?: number;
  waveBlockage: boolean;
  diversitySpacingM: number;
  radioId: string;
  radio: RadioParams;
  antennaId: string;
  antenna: AntennaParams;
  extraLossDb: number;
  interferenceRiseDb: number;
  bankLossDb: number;
  /** Heading (deg true): satellite masking sectors are relative to it. */
  headingDeg: number;
  /** Satellite or terrestrial internet attachment (SPEC §6.9); absent = none. */
  sat?: SatAttachmentSpec;
}

export interface TrafficClass {
  id: string;
  label: string;
  /** Lower = served first (strict priority, assumed). */
  priority: number;
  isC2: boolean;
  isVideo: boolean;
  rateBps: number;
  packetBytes: number;
}

export interface ScenarioFlow {
  id: string;
  classId: string;
  src: string;
  dst: string;
  /** Overrides the class rate (e.g. a different camera or codec for this flow). */
  rateBps?: number;
}

export interface Scenario {
  version: 1;
  name: string;
  env: {
    freqHz: number;
    bandwidthHz: number;
    kFactor: number;
    pol: Polarisation;
    seaState: DouglasSeaState;
  };
  phy: { mimoGainDb: number; marginDb: number };
  mac: MacParams & { interferenceMarginDb: number };
  nodes: ScenarioNode[];
  classes: TrafficClass[];
  flows: ScenarioFlow[];
  requirements: Requirements;
  satellite: { policy: SatPolicy; internetDelayS: number; services: SatService[] };
  /** Also solve the ideal multi-path LP for comparison (SPEC §6.6). */
  ideal: boolean;
}
