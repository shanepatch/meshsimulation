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
 * `analyseScenario` analyses one moment in time; `runMission` (M6) steps a mission through time.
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
  /** Steady course and speed (ships, M6): position at time t = position moved along the course by speed·t. */
  velocity?: { courseDeg: number; speedMps: number };
}

/**
 * Logistics delivery mission (SPEC §7, §7.1; M6). The UAV node flies from the launch node (a ship) to the
 * receiving node (which may be moving), delivers, and returns. Heights are antenna heights (m).
 */
export interface LogisticsMission {
  template: 'logistics';
  uavId: string;
  launchId: string;
  receiveId: string;
  /** Height of the UAV on the deck (antenna, above the waterline). */
  deckAltM: number;
  cruiseAltM: number;
  delivery: 'hover' | 'land';
  hoverAltM: number;
  holdS: number;
  cruiseSpeedMps: number;
  verticalSpeedMps: number;
  turnRateDegS: number;
  returnToLaunch: boolean;
  /** Time step (s), SPEC §7 default 5 s. */
  stepS: number;
  /** Platform endurance (s) and range (m) as published; the usable share is (1 − landing reserve). */
  enduranceS: number;
  maxRangeM: number;
  landingReserveFraction: number;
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
  /** Seed for every random draw (LEO handover outages, M6). */
  seed?: number;
  mission?: LogisticsMission;
}
