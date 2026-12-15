import { C, R_E } from '../propagation/constants';
import { abs, add, cx, div, expj, scale, sqrt, sub, mul, type Cx } from '../propagation/complex';
import { seaPermittivity } from '../propagation/seawater';
import { radioHorizon, TWO_RAY_FLOOR_DB } from '../propagation/tworay';

/**
 * Spherical-earth two-ray over sea (SPEC §4.1), extended for the mesh planner:
 * - horizontal as well as vertical polarisation (§4.1);
 * - per-ray antenna amplitude weights, so an elevation pattern (§4.5) can weight the direct
 *   and sea-reflected rays at their own departure angles;
 * - an extra loss on the direct ray only, for wave blockage (§4.4);
 * - the geometry is returned for the link breakdown.
 *
 * With vertical polarisation, unit weights and no direct-ray loss it reproduces the copied
 * Range Planner `twoRayGainDb` exactly (same bisection, floor and horizon rules); a test enforces it.
 */

export type Polarisation = 'V' | 'H';

export interface TwoRayGeometry {
  /** Ground range from end 1 to the reflection point, and from there to end 2 (m). */
  d1M: number;
  d2M: number;
  /** Effective heights above the tangent plane at the reflection point (m). */
  h1eM: number;
  h2eM: number;
  /** Grazing angle at the reflection point (rad). */
  grazingRad: number;
  /** Path difference reflected − direct (m). */
  pathDiffM: number;
  /** Elevation of the direct ray at each end, positive up (rad). */
  directElev1Rad: number;
  directElev2Rad: number;
  /** Elevation of the reflected ray at each end (negative: below the local horizontal) (rad). */
  reflElev1Rad: number;
  reflElev2Rad: number;
  /** Divergence factor D and Ament roughness factor ρ. */
  divergence: number;
  roughness: number;
  /** Complex Fresnel reflection coefficient for the chosen polarisation. */
  gamma: Cx;
}

export interface TwoRayOptions {
  /** k-factor (default 4/3). */
  k?: number;
  /** RMS sea surface height for Ament roughness (m) (default 0.5, as the Range Planner). */
  sigmaHM?: number;
  pol?: Polarisation;
  /**
   * Antenna field-amplitude weight (linear, 1 = pattern peak) as a function of elevation angle (rad)
   * at end 1 and end 2. Default: isotropic in elevation.
   */
  pattern1?: (elevRad: number) => number;
  pattern2?: (elevRad: number) => number;
  /** Extra loss on the direct ray only (dB), e.g. wave blockage. Default 0. */
  directLossDb?: number;
}

export interface TwoRayDetailedResult {
  los: boolean;
  /** Field sum relative to free space with both antennas at pattern peak (dB), floored at TWO_RAY_FLOOR_DB. */
  gainDb: number;
  /** Pattern loss on the direct ray alone (dB, ≥ 0): the "antenna pattern" term of the breakdown. */
  directPatternLossDb: number;
  geometry: TwoRayGeometry | null;
}

const unit = () => 1;

/** Ray elevation at the end at height hFrom, toward hTo at ground range d, on an earth of radius a (rad). */
export function directElevationRad(hFrom: number, hTo: number, d: number, a: number): number {
  return Math.atan2(hTo - hFrom, d) - d / (2 * a);
}

export function twoRayDetailed(
  d: number,
  h1: number,
  h2: number,
  fHz: number,
  opts: TwoRayOptions = {},
): TwoRayDetailedResult {
  const k = opts.k ?? 4 / 3;
  const sigmaH = opts.sigmaHM ?? 0.5;
  const pol = opts.pol ?? 'V';
  const p1 = opts.pattern1 ?? unit;
  const p2 = opts.pattern2 ?? unit;
  const directAmp = 10 ** (-(opts.directLossDb ?? 0) / 20);
  const a = k * R_E;
  const lam = C / fHz;
  if (d < 1) return { gainDb: 0, los: true, directPatternLossDb: 0, geometry: null };
  if (d >= radioHorizon(h1, h2, k)) return { gainDb: -200, los: false, directPatternLossDb: 0, geometry: null };

  // Reflection point d1 (from end 1) by bisection: h1'/d1 = h2'/d2 (identical to the copied core).
  const g = (x: number) => {
    const y = d - x;
    return (h1 - (x * x) / (2 * a)) / x - (h2 - (y * y) / (2 * a)) / y;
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
  if (h1e <= 0 || h2e <= 0) return { gainDb: -200, los: false, directPatternLossDb: 0, geometry: null };

  const psi = Math.atan(h1e / d1);
  const delta = (2 * h1e * h2e) / d;
  const eps = seaPermittivity(fHz);
  const s = Math.sin(psi);
  const c = Math.cos(psi);
  const root = sqrt(sub(eps, cx(c * c)));
  const gamma =
    pol === 'V'
      ? div(sub(scale(eps, s), root), add(scale(eps, s), root))
      : div(sub(cx(s), root), add(cx(s), root));
  const D = (1 + (2 * d1 * d2) / (a * d * Math.tan(psi))) ** -0.5;
  const rho = Math.exp(-2 * ((2 * Math.PI * sigmaH * s) / lam) ** 2);

  const geometry: TwoRayGeometry = {
    d1M: d1,
    d2M: d2,
    h1eM: h1e,
    h2eM: h2e,
    grazingRad: psi,
    pathDiffM: delta,
    directElev1Rad: directElevationRad(h1, h2, d, a),
    directElev2Rad: directElevationRad(h2, h1, d, a),
    // Leaves each antenna at −ψ to the tangent plane at the reflection point, which is tilted by d_i/a.
    reflElev1Rad: -(psi + d1 / a),
    reflElev2Rad: -(psi + d2 / a),
    divergence: D,
    roughness: rho,
    gamma,
  };

  const wDirect = p1(geometry.directElev1Rad) * p2(geometry.directElev2Rad);
  const wRefl = p1(geometry.reflElev1Rad) * p2(geometry.reflElev2Rad);
  const E = add(cx(wDirect * directAmp), scale(mul(gamma, expj((-2 * Math.PI * delta) / lam)), D * rho * wRefl));
  const mag = abs(E);
  return {
    los: true,
    gainDb: mag > 0 ? Math.max(20 * Math.log10(mag), TWO_RAY_FLOOR_DB) : TWO_RAY_FLOOR_DB,
    directPatternLossDb: -20 * Math.log10(wDirect),
    geometry,
  };
}
