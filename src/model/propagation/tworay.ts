import { C, R_E } from './constants';
import { abs, add, cx, div, expj, mul, scale, sqrt, sub } from './complex';
import { seaPermittivity } from './seawater';

/** Excess-gain floor (dB), per spec §5.3 step 8. */
export const TWO_RAY_FLOOR_DB = -60;

/** Radio horizon (m) for two antenna heights AMSL on a k-factor earth. */
export function radioHorizon(h1: number, h2: number, k: number): number {
  const a = k * R_E;
  return Math.sqrt(2 * a * Math.max(h1, 0)) + Math.sqrt(2 * a * Math.max(h2, 0));
}

export interface TwoRayResult {
  /** Excess gain over free space (dB). Meaningless when !los. */
  gainDb: number;
  /** False when beyond the radio horizon. */
  los: boolean;
}

/**
 * Spherical-earth two-ray (direct + sea reflection) excess gain.
 * Port of `two_ray_gain_db` (spec Appendix A). d: ground range (m); h1, h2: heights AMSL (m).
 */
export function twoRayGainDb(
  d: number,
  h1: number,
  h2: number,
  fHz: number,
  k = 4 / 3,
  sigmaH = 0.5,
): TwoRayResult {
  const a = k * R_E;
  const lam = C / fHz;
  if (d < 1) return { gainDb: 0, los: true };
  if (d >= radioHorizon(h1, h2, k)) return { gainDb: -200, los: false };

  // Reflection point d1 (from antenna 1) by bisection: h1'/d1 = h2'/d2
  const g = (d1: number) => {
    const d2 = d - d1;
    return (h1 - (d1 * d1) / (2 * a)) / d1 - (h2 - (d2 * d2) / (2 * a)) / d2;
  };
  let lo = 1e-3;
  let hi = d - 1e-3;
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (g(lo) * g(mid) <= 0) hi = mid;
    else lo = mid;
  }
  const d1 = 0.5 * (lo + hi);
  const d2 = d - d1;
  const h1e = h1 - (d1 * d1) / (2 * a);
  const h2e = h2 - (d2 * d2) / (2 * a);
  if (h1e <= 0 || h2e <= 0) return { gainDb: -200, los: false };

  const psi = Math.atan(h1e / d1);
  const delta = (2 * h1e * h2e) / d;
  const eps = seaPermittivity(fHz);
  const s = Math.sin(psi);
  const c = Math.cos(psi);
  const root = sqrt(sub(eps, cx(c * c)));
  const epsS = scale(eps, s);
  const gamV = div(sub(epsS, root), add(epsS, root));
  const D = (1 + (2 * d1 * d2) / (a * d * Math.tan(psi))) ** -0.5;
  const rho = Math.exp(-2 * ((2 * Math.PI * sigmaH * s) / lam) ** 2);
  const E = add(cx(1), scale(mul(gamV, expj((-2 * Math.PI * delta) / lam)), D * rho));
  return { gainDb: Math.max(20 * Math.log10(abs(E)), TWO_RAY_FLOOR_DB), los: true };
}
