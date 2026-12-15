/**
 * Horizontal pattern loss (dB) of a directional antenna: Gaussian main lobe
 * 12·(Δθ/θ3dB)², capped at gain + 5 dB (i.e. a −5 dBi side/back floor).
 */
export function directionalPatternLossDb(deltaDeg: number, beamwidthDeg: number, gainDbi: number): number {
  const loss = 12 * (deltaDeg / beamwidthDeg) ** 2;
  return Math.min(loss, gainDbi + 5);
}
