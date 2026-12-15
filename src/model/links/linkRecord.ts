import { obstacleLoss } from '../propagation/diffraction';
import { fsplDb } from '../propagation/fspl';
import { angleDiff, gdist, initialBearing } from '../propagation/geo';
import { directionalPatternLossDb } from '../propagation/pattern';
import { R_E } from '../propagation/constants';
import type { ElevationPattern } from '../link/elevationPattern';
import { pathGain, pathGainPercentileDb, type PathEnd } from '../link/pathGain';
import { directElevationRad } from '../link/twoRayDetailed';
import { linkRate, type LinkRate } from '../phy/linkRate';
import { noiseFloorDbm } from '../phy/noise';
import type { LinkSettings, MeshNode } from './types';

/**
 * Link record for one pair of nodes, both directions (SPEC §5.3). This is the input to the mesh model.
 *
 * Received power (dBm), per direction:
 *   Pr = P_tx,chain + G_tx − L_feeder,tx − L_extra,tx − L_hpattern,tx − L_bank,tx
 *       + G_rx − L_feeder,rx − L_extra,rx − L_hpattern,rx − L_bank,rx
 *       − FSPL − L_obstacle + G_path + G_mimo
 * G_path is the path-gain distribution (two-ray with elevation patterns, wave blockage and MRC, §4.3–4.6);
 * G_mimo = mimoGainDb with one antenna height, mimoGainDb − 3 with two (MRC replaces the 3 dB, §4.6).
 * SNR = Pr − N_rx with N_rx = −174 + 10·log10(B) + NF_rx + rise_rx (§5.1).
 */
export interface LinkDirection {
  txId: string;
  rxId: string;
  meanPrDbm: number;
  p5PrDbm: number;
  noiseDbm: number;
  meanSnrDb: number;
  p5SnrDb: number;
  rate: LinkRate;
  /** Rate available 95 % of the time is at least the lowest mode. */
  usable: boolean;
}

export interface LinkTerms {
  fsplDb: number;
  /** Mean and 5th-percentile path gain over motion (two-ray incl. elevation pattern and wave blockage, MRC). */
  pathGainMeanDb: number;
  pathGainP5Db: number;
  /** Of which, for the breakdown (approximate: the terms interact through the interference pattern): */
  waveBlockageMeanDb: number;
  elevationPatternDirectDb: number;
  /** Horizontal pattern loss at each end toward the other (dB). */
  hPatternADb: number;
  hPatternBDb: number;
  obstacleDb: number;
  obstacleName: string | null;
  mimoDb: number;
  branches: 1 | 2;
}

export interface LinkRecord {
  aId: string;
  bId: string;
  distanceM: number;
  bearingAbDeg: number;
  bearingBaDeg: number;
  /** Direct-ray elevation at each end toward the other, at nominal heights (deg). */
  elevationAbDeg: number;
  elevationBaDeg: number;
  /** Fraction of the time with line of sight. */
  losFraction: number;
  terms: LinkTerms;
  ab: LinkDirection;
  ba: LinkDirection;
}

const DEG = 180 / Math.PI;

function elevationPattern(n: MeshNode): ElevationPattern | null {
  const v = n.antenna.verticalBeamwidthDeg;
  if (v == null) return null;
  return { peakGainDbi: n.antenna.peakGainDbi, verticalBeamwidthDeg: v, floorDbi: n.antenna.floorDbi, tiltDeg: n.antenna.tiltDeg };
}

function pathEnd(n: MeshNode): PathEnd {
  return {
    heightM: n.antennaHeightM,
    heightSigmaM: n.heightSigmaM,
    minHeightM: n.minHeightM,
    diversitySpacingM: n.diversitySpacingM,
    elevationPattern: elevationPattern(n),
    waveBlockage: n.waveBlockage,
  };
}

/** Horizontal pattern loss of n's antenna toward bearing (deg); directional antennas only. */
export function horizontalPatternLossDb(n: MeshNode, bearingDeg: number, peer: MeshNode, nodes?: ReadonlyMap<string, MeshNode>): number {
  const a = n.antenna;
  if (a.type !== 'directional') return 0;
  const b = a.boresight ?? { bearingDeg: 0 };
  let boresight: number;
  if ('bearingDeg' in b) boresight = b.bearingDeg;
  else if ('trackPeer' in b) boresight = bearingDeg;
  else {
    const t = b.trackNodeId === peer.id ? peer : nodes?.get(b.trackNodeId);
    if (!t) throw new Error(`${n.id}: tracked node ${b.trackNodeId} not found`);
    boresight = initialBearing(n.position, t.position);
  }
  return directionalPatternLossDb(angleDiff(bearingDeg, boresight), a.horizontalBeamwidthDeg ?? 30, a.peakGainDbi);
}

export function linkRecord(a: MeshNode, b: MeshNode, s: LinkSettings, nodes?: ReadonlyMap<string, MeshNode>): LinkRecord {
  const d = gdist(a.position, b.position);
  const bAb = initialBearing(a.position, b.position);
  const bBa = initialBearing(b.position, a.position);
  const kA = s.kFactor * R_E;

  const dist = pathGain(d, pathEnd(a), pathEnd(b), { freqHz: s.freqHz, kFactor: s.kFactor, pol: s.pol, sea: s.sea, samples: s.samples });
  const fspl = fsplDb(d, s.freqHz);
  const hA = horizontalPatternLossDb(a, bAb, b, nodes);
  const hB = horizontalPatternLossDb(b, bBa, a, nodes);
  const obs = s.obstacles?.length
    ? obstacleLoss(a.position, a.antennaHeightM, b.antennaHeightM, d, bAb, s.obstacles, s.freqHz, s.kFactor)
    : { lossDb: 0, obstacle: null };
  const mimoDb = dist.branches === 2 ? s.mimoGainDb - 3 : s.mimoGainDb;

  const endA = a.antenna.peakGainDbi - a.antenna.feederLossDb - a.extraLossDb - hA - a.bankLossDb;
  const endB = b.antenna.peakGainDbi - b.antenna.feederLossDb - b.extraLossDb - hB - b.bankLossDb;
  const common = endA + endB - fspl - obs.lossDb + mimoDb; // + path gain

  const direction = (tx: MeshNode, rx: MeshNode): LinkDirection => {
    const base = tx.radio.txDbmPerChain + common;
    const noise = noiseFloorDbm(s.bandwidthHz, rx.radio.noiseFigureDb, rx.interferenceRiseDb);
    const rate = linkRate(
      dist.samples.map((x) => ({ snrDb: base + x.gainDb - noise, weight: x.weight })),
      s.modes,
      s.marginDb,
      s.bandwidthHz,
      s.numerology,
    );
    const meanPr = base + dist.meanDb;
    const p5Pr = base + pathGainPercentileDb(dist, 0.05);
    return {
      txId: tx.id,
      rxId: rx.id,
      meanPrDbm: meanPr,
      p5PrDbm: p5Pr,
      noiseDbm: noise,
      meanSnrDb: meanPr - noise,
      p5SnrDb: p5Pr - noise,
      rate,
      usable: rate.rate95Bps > 0,
    };
  };

  return {
    aId: a.id,
    bId: b.id,
    distanceM: d,
    bearingAbDeg: bAb,
    bearingBaDeg: bBa,
    elevationAbDeg: directElevationRad(a.antennaHeightM, b.antennaHeightM, d, kA) * DEG,
    elevationBaDeg: directElevationRad(b.antennaHeightM, a.antennaHeightM, d, kA) * DEG,
    losFraction: dist.losFraction,
    terms: {
      fsplDb: fspl,
      pathGainMeanDb: dist.meanDb,
      pathGainP5Db: pathGainPercentileDb(dist, 0.05),
      waveBlockageMeanDb: dist.meanBlockageDb,
      elevationPatternDirectDb: dist.meanDirectPatternLossDb,
      hPatternADb: hA,
      hPatternBDb: hB,
      obstacleDb: obs.lossDb,
      obstacleName: obs.obstacle,
      mimoDb,
      branches: dist.branches,
    },
    ab: direction(a, b),
    ba: direction(b, a),
  };
}

/** Link records for every unordered pair (each holds both directions). */
export function allLinkRecords(nodes: readonly MeshNode[], s: LinkSettings): LinkRecord[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out: LinkRecord[] = [];
  for (let i = 0; i < nodes.length; i++)
    for (let j = i + 1; j < nodes.length; j++) out.push(linkRecord(nodes[i]!, nodes[j]!, s, byId));
  return out;
}
