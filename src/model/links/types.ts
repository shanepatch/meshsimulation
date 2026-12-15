import type { LatLon } from '../propagation/geo';
import type { Obstacle } from '../propagation/types';
import type { Polarisation } from '../link/twoRayDetailed';
import type { Numerology, PhyMode } from '../phy/modes';
import type { SeaParams } from '../sea/seaState';

/** All SI: m, Hz, dBm, dB; angles in degrees where named *Deg. */

export type NodeKind = 'ground' | 'ship' | 'usv' | 'uav';

export interface RadioParams {
  txDbmPerChain: number;
  chains: number;
  noiseFigureDb: number;
}

export type Boresight = { bearingDeg: number } | { trackNodeId: string } | { trackPeer: true };

export interface AntennaParams {
  type: 'omni' | 'directional';
  peakGainDbi: number;
  /** Directional only: horizontal 3 dB beamwidth (deg) and pointing. */
  horizontalBeamwidthDeg?: number;
  boresight?: Boresight;
  /** Vertical 3 dB beamwidth (deg); null/undefined = no elevation pattern. */
  verticalBeamwidthDeg?: number | null;
  floorDbi?: number;
  tiltDeg?: number;
  feederLossDb: number;
}

export interface MeshNode {
  id: string;
  name: string;
  kind: NodeKind;
  position: LatLon;
  /** Antenna height above mean sea level (m): AMSL for ground stations and UAVs, above waterline for ships/USVs. */
  antennaHeightM: number;
  /** σ of vertical motion (m): USV heave or UAV altitude hold. 0 = fixed. */
  heightSigmaM: number;
  /** Clamp for the moving height (m), e.g. 0.3 for USVs. */
  minHeightM?: number;
  /** Apply wave blockage near this end (low sea-surface antenna). */
  waveBlockage: boolean;
  /** Second antenna this far below (m); 0 = none. */
  diversitySpacingM: number;
  radio: RadioParams;
  antenna: AntennaParams;
  /** Other fixed losses at this end (dB), e.g. airframe. */
  extraLossDb: number;
  /** Site interference-and-noise rise (dB), applied when this node receives (SPEC §5.1). */
  interferenceRiseDb: number;
  /** Bank-angle loss in force at this instant (dB) (SPEC §4.5). */
  bankLossDb: number;
}

export interface LinkSettings {
  freqHz: number;
  bandwidthHz: number;
  kFactor: number;
  pol: Polarisation;
  sea: SeaParams;
  /** MIMO combining gain for a single antenna height (dB); MRC replaces it with two heights (SPEC §4.6). */
  mimoGainDb: number;
  /** Mode switching margin (dB) (SPEC §5.2). */
  marginDb: number;
  modes: readonly PhyMode[];
  numerology: Numerology;
  /** Height samples per moving end (default 64). */
  samples?: number;
  obstacles?: readonly Obstacle[];
}
