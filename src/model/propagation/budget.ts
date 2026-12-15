import { fsplDb } from './fspl';
import { angleDiff } from './geo';
import { directionalPatternLossDb } from './pattern';
import { twoRayGainDb } from './tworay';
import type { AirVehicle, GroundNode, LinkEnv } from './types';

export interface PathGeometry {
  /** Ground range node→aircraft (m). */
  rangeM: number;
  /** Bearing node→aircraft (deg T). */
  bearingDeg: number;
  /** Obstacle diffraction loss (dB), from obstacleLoss(); default 0. */
  obstacleLossDb?: number;
}

export interface LinkResult {
  los: boolean;
  fsplDb: number;
  /** Effective excess gain over free space incl. diversity combining (dB), relative to a single +MIMO branch. */
  twoRayDb: number;
  patternLossDb: number;
  obstacleLossDb: number;
  /** Received power in free space (no reflection), with MIMO (dBm). */
  freeSpaceDownDbm: number;
  upDbm: number;
  downDbm: number;
  marginUpDb: number;
  marginDownDb: number;
  /** min(marginUp, marginDown); −Infinity beyond the horizon. */
  marginDb: number;
  /** Received power in the limiting direction (dBm). */
  limitingDbm: number;
  /** Free-space received power in the limiting direction, with MIMO and no reflection (dBm). */
  freeSpaceDbm: number;
  limiting: 'up' | 'down';
}

/** Horizontal pattern loss for the node toward a given bearing (0 for omni). */
export function nodePatternLoss(node: GroundNode, bearingDeg: number): number {
  if (node.antennaType !== 'directional') return 0;
  const delta = angleDiff(bearingDeg, node.boresightDeg ?? 0);
  return directionalPatternLossDb(delta, node.beamwidthDeg ?? 30, node.gainDbi);
}

/**
 * Combined propagation term (dB) added to the "no-MIMO" budget.
 * Single antenna: MIMO + G2ray. Height diversity: power sum of two branches
 * (h2 and h2 − spacing), each at (budget − 3 dB) where budget includes MIMO,
 * i.e. each branch at the no-MIMO budget (spec §5.4; validated by §9 94 km case).
 */
export function propagationTermDb(
  d: number,
  hAir: number,
  node: GroundNode,
  env: LinkEnv,
): { termDb: number; los: boolean } {
  const g1 = twoRayGainDb(d, hAir, node.antennaAmslM, env.freqHz, env.kFactor, env.sigmaHM);
  if (node.diversitySpacingM > 0) {
    const g2 = twoRayGainDb(
      d,
      hAir,
      node.antennaAmslM - node.diversitySpacingM,
      env.freqHz,
      env.kFactor,
      env.sigmaHM,
    );
    const los = g1.los || g2.los;
    if (!los) return { termDb: -Infinity, los };
    const p = (g: typeof g1) => (g.los ? 10 ** (g.gainDb / 10) : 0);
    return { termDb: 10 * Math.log10(p(g1) + p(g2)) + (env.mimoGainDb - 3), los };
  }
  if (!g1.los) return { termDb: -Infinity, los: false };
  return { termDb: env.mimoGainDb + g1.gainDb, los: true };
}

/** Two-way link budget between a ground node and the aircraft (spec §5.4). */
export function linkBudget(node: GroundNode, air: AirVehicle, env: LinkEnv, geom: PathGeometry): LinkResult {
  const d = geom.rangeM;
  const fspl = fsplDb(d, env.freqHz);
  const pattern = nodePatternLoss(node, geom.bearingDeg);
  const obstacle = geom.obstacleLossDb ?? 0;
  const { termDb, los } = propagationTermDb(d, air.altitudeAmslM, node, env);

  const nodeAnt = node.gainDbi - node.feederLossDb - pattern;
  const airAnt = air.gainDbi - air.airframeLossDb - air.feederLossDb;
  const common = nodeAnt + airAnt - fspl - obstacle;

  const upDbm = node.txDbmPerChain + common + termDb;
  const downDbm = air.txDbmPerChain + common + termDb;
  const marginUpDb = upDbm - env.thresholdDbm;
  const marginDownDb = downDbm - env.thresholdDbm;
  return {
    los,
    fsplDb: fspl,
    twoRayDb: termDb - env.mimoGainDb,
    patternLossDb: pattern,
    obstacleLossDb: obstacle,
    freeSpaceDownDbm: air.txDbmPerChain + common + env.mimoGainDb,
    upDbm,
    downDbm,
    marginUpDb,
    marginDownDb,
    marginDb: Math.min(marginUpDb, marginDownDb),
    limitingDbm: Math.min(upDbm, downDbm),
    freeSpaceDbm: Math.min(node.txDbmPerChain, air.txDbmPerChain) + common + env.mimoGainDb,
    limiting: marginDownDb <= marginUpDb ? 'down' : 'up',
  };
}
