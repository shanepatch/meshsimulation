import type { LatLon } from './geo';

/** All quantities SI: metres, Hz, dBm, dB, degrees for angles. */

export interface RadioPreset {
  id: string;
  name: string;
  txDbmPerChain: number;
  chains: number;
  sensitivityDbm: number;
  notes?: string;
}

export type AntennaType = 'omni' | 'directional';
export type NodeRole = 'c2' | 'monitoring';

export interface GroundNode {
  id: string;
  name: string;
  position: LatLon;
  txDbmPerChain: number;
  /** Antenna height above mean sea level (m). */
  antennaAmslM: number;
  antennaType: AntennaType;
  gainDbi: number;
  /** Directional only. */
  boresightDeg?: number;
  beamwidthDeg?: number;
  feederLossDb: number;
  /** Vertical diversity spacing (m); 0 = off. */
  diversitySpacingM: number;
  role: NodeRole;
  /** UI: radio preset the values were filled from. */
  presetId?: string;
}

export interface AirVehicle {
  name: string;
  txDbmPerChain: number;
  gainDbi: number;
  airframeLossDb: number;
  feederLossDb: number;
  altitudeAmslM: number;
  groundSpeedMps: number;
  presetId?: string;
}

export interface LinkEnv {
  freqHz: number;
  /** Receive threshold applied to both ends (dBm). */
  thresholdDbm: number;
  mimoGainDb: number;
  kFactor: number;
  sigmaHM: number;
  /** "Usable": availability ≥ usableFraction over any usableWindowM window. */
  usableFraction: number;
  usableWindowM: number;
}

export interface Leg {
  start: LatLon;
  bearingDeg: number;
  lengthM: number;
}

/** Obstacle as used by the model (position known). */
export interface Obstacle extends LatLon {
  name: string;
  heightM: number;
  allowanceM?: number;
  radiusM: number;
  notes?: string;
}

/** Obstacle as stored in data/obstacles.json and the scenario; position may be unconfirmed (null). */
export interface ObstacleDef {
  id: string;
  name: string;
  lat: number | null;
  lon: number | null;
  /** Height AMSL (m). */
  heightM: number;
  /** Extra height for structures/trees (m). */
  allowanceM: number;
  radiusM: number;
  enabled: boolean;
  notes?: string;
}

/** Leg start: the C2 node's position, or a custom point. */
export type LegStartMode = 'c2' | 'custom';

/** Complete planning scenario (spec §4). */
export interface Scenario {
  version: 1;
  nodes: GroundNode[];
  air: AirVehicle;
  leg: { startMode: LegStartMode; customStart: LatLon; bearingDeg: number; lengthM: number };
  env: LinkEnv & { thresholdPresetId?: string };
  obstacles: ObstacleDef[];
}
