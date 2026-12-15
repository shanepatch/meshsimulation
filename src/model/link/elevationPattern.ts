/**
 * Elevation (vertical-plane) antenna pattern (SPEC §4.5).
 * Same Gaussian main-lobe form as the Range Planner's horizontal pattern: loss = 12·(θ/θ3dB)² dB,
 * where θ is the angle from the beam peak (the horizontal for an omni), capped so the gain never
 * falls below a floor (default −10 dBi). ASSUMED shape until antenna pattern measurements exist.
 */
export interface ElevationPattern {
  /** Peak gain (dBi), used only to place the floor. */
  peakGainDbi: number;
  /** Vertical 3 dB beamwidth (deg). Default for UAV omnis: 60° (§4.5). */
  verticalBeamwidthDeg: number;
  /** Minimum gain (dBi). Default −10 dBi (§4.5). */
  floorDbi?: number;
  /** Beam tilt (deg, positive up). Default 0. */
  tiltDeg?: number;
}

export const DEFAULT_UAV_VERTICAL_BEAMWIDTH_DEG = 60;
export const DEFAULT_PATTERN_FLOOR_DBI = -10;

/** Pattern loss (dB, ≥ 0) relative to the peak at elevation elevRad. */
export function elevationPatternLossDb(p: ElevationPattern, elevRad: number): number {
  const theta = (elevRad * 180) / Math.PI - (p.tiltDeg ?? 0);
  const loss = 12 * (theta / p.verticalBeamwidthDeg) ** 2;
  const cap = p.peakGainDbi - (p.floorDbi ?? DEFAULT_PATTERN_FLOOR_DBI);
  return Math.min(loss, Math.max(cap, 0));
}

/** Field-amplitude weight (linear, 1 at peak) for twoRayDetailed; isotropic when no pattern. */
export function elevationAmplitude(p: ElevationPattern | null | undefined): (elevRad: number) => number {
  if (!p) return () => 1;
  return (e) => 10 ** (-elevationPatternLossDb(p, e) / 20);
}
