import { C, R_E } from '../propagation/constants';
import { knifeEdgeJ } from '../propagation/diffraction';
import type { SeaParams } from './seaState';

/**
 * Wave blockage of the direct ray near a low antenna (SPEC §4.4). Labelled "wave blockage (approx.)".
 * The crest is a knife edge of height Hs/2 above mean sea level at the dominant swell wavelength
 * 1.56·Tp² from the low end. The direct ray's height there follows the same k-earth geometry as the
 * copied obstacle model, and the loss is ITU-R P.526 J(v).
 *
 * hLow: the low antenna's height (m above mean sea level, at this instant of heave);
 * hFar: the other end's height (m); d: ground range (m).
 */
export function waveBlockageLossDb(hLow: number, hFar: number, d: number, fHz: number, sea: SeaParams, k = 4 / 3): number {
  const x = sea.crestDistanceM;
  if (sea.crestHeightM <= 0 || !(x > 0 && x < d)) return 0;
  const a = k * R_E;
  const lam = C / fHz;
  const z = hLow + ((hFar - hLow) * x) / d - (x * (d - x)) / (2 * a);
  const f1 = Math.sqrt((lam * x * (d - x)) / d);
  return knifeEdgeJ((Math.SQRT2 * (sea.crestHeightM - z)) / f1);
}
