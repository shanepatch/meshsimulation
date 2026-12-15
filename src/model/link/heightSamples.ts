/**
 * Sampling of a normally distributed antenna height h = h0 + z, z ~ N(0, σ²) (SPEC §4.3).
 *
 * Two rules (agreed with Shane, 15 Dec 2026):
 * - Mean, 5th percentile and outage all use N equal-probability heights (default 64), at the normal
 *   quantiles of (i + ½)/N, each with weight 1/N. Seven Gauss–Hermite points are excellent for the
 *   mean but too coarse for a percentile (their weights jump from 3 % to 27 %).
 * - The 7-point Gauss–Hermite rule the spec names is kept as a cross-check of the mean.
 * Heights are clamped at a minimum (0.3 m for USVs, §4.3).
 */

export interface WeightedSample {
  /** Standard-normal deviate. */
  z: number;
  weight: number;
}

export const DEFAULT_HEIGHT_SAMPLES = 64;
export const USV_MIN_HEIGHT_M = 0.3;
/** UAV altitude-hold error σ (m), SPEC §4.3 default. */
export const DEFAULT_UAV_ALTITUDE_SIGMA_M = 5;

/** Inverse standard normal CDF (Acklam's rational approximation, |rel. error| < 1.2e-9). */
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) throw new Error(`normalQuantile: p must be in (0, 1), got ${p}`);
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p > 1 - pl) return -normalQuantile(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) /
    (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1)
  );
}

/** N equal-probability standard-normal samples. */
export function equalProbabilitySamples(n = DEFAULT_HEIGHT_SAMPLES): WeightedSample[] {
  return Array.from({ length: n }, (_, i) => ({ z: normalQuantile((i + 0.5) / n), weight: 1 / n }));
}

/** 7-point Gauss–Hermite rule, rescaled to the standard normal (z = √2·x, w = w_H/√π). */
export function gaussHermite7(): WeightedSample[] {
  const x = [0, 0.8162878828589647, 1.6735516287674714, 2.651961356835233];
  const w = [0.8102646175568073, 0.4256072526101278, 0.05451558281912703, 0.0009717812450995192];
  const out: WeightedSample[] = [];
  for (let i = 0; i < 4; i++) {
    const wt = w[i]! / Math.sqrt(Math.PI);
    out.push({ z: Math.SQRT2 * x[i]!, weight: wt });
    if (i > 0) out.push({ z: -Math.SQRT2 * x[i]!, weight: wt });
  }
  return out.sort((p, q) => p.z - q.z);
}

/** Heights h0 + σ·z, clamped at hMin, with the rule's weights. σ = 0 gives one sample. */
export function heightSamples(h0: number, sigma: number, rule: WeightedSample[], hMin = -Infinity): { h: number; weight: number }[] {
  if (!(sigma > 0)) return [{ h: Math.max(h0, hMin), weight: 1 }];
  return rule.map(({ z, weight }) => ({ h: Math.max(h0 + sigma * z, hMin), weight }));
}
