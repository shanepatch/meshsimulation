import { phyRateBps, selectMode, type Numerology, type PhyMode } from './modes';

/**
 * PHY rate over the motion of a link's ends (SPEC §5.2): the mode is chosen per height sample, then
 * the time-averaged rate, the share of time in each mode and the 95 % planning rate are reported.
 */
export interface RateSample {
  snrDb: number;
  weight: number;
}

export interface LinkRate {
  /** Probability-weighted mean PHY rate (bit/s). */
  meanRateBps: number;
  /** Highest rate available at least 95 % of the time (bit/s): the C2 planning rate. */
  rate95Bps: number;
  /** Mode giving rate95 (null if none). */
  mode95: PhyMode | null;
  /** Fraction of time below the rate95 mode's switching point (≤ 5 %): its outage probability. */
  outage95: number;
  /** Fraction of time with no usable mode at all. */
  noModeFraction: number;
  /** Fraction of time in each mode, by id ("none" for no mode). */
  modeFractions: Record<string, number>;
}

export const PLANNING_AVAILABILITY = 0.95;

export function linkRate(
  samples: readonly RateSample[],
  modes: readonly PhyMode[],
  marginDb: number,
  bandwidthHz: number,
  n: Numerology,
  availability = PLANNING_AVAILABILITY,
): LinkRate {
  const per = samples.map((s) => {
    const m = selectMode(s.snrDb, modes, marginDb, bandwidthHz, n);
    return { m, rate: m ? phyRateBps(m, bandwidthHz, n) : 0, w: s.weight };
  });
  const total = per.reduce((a, x) => a + x.w, 0);
  const modeFractions: Record<string, number> = {};
  let mean = 0;
  for (const x of per) {
    mean += (x.w / total) * x.rate;
    const id = x.m?.id ?? 'none';
    modeFractions[id] = (modeFractions[id] ?? 0) + x.w / total;
  }
  // Largest rate r with P(rate < r) ≤ 1 − availability.
  per.sort((a, b) => a.rate - b.rate);
  const allowed = 1 - availability + 1e-12;
  let below = 0;
  let rate95 = 0;
  let mode95: PhyMode | null = null;
  let outage95 = 0;
  for (let i = 0; i < per.length; ) {
    const r = per[i]!.rate;
    if (below > allowed) break;
    rate95 = r;
    mode95 = per[i]!.m;
    outage95 = below;
    let j = i;
    while (j < per.length && per[j]!.rate === r) below += per[j++]!.w / total;
    i = j;
  }
  return {
    meanRateBps: mean,
    rate95Bps: rate95,
    mode95,
    outage95,
    noModeFraction: modeFractions.none ?? 0,
    modeFractions,
  };
}
