import type { Profile, ProfileSample } from './profile';
import type { LinkEnv } from './types';

export interface NullBand {
  /** Abscissa (m) where margin first goes negative / recovers (linearly interpolated). */
  startX: number;
  endX: number;
  widthM: number;
  /** True if the band runs on into the radio horizon. */
  toHorizon: boolean;
  /** True if the link never recovers within the profile (the band is "lost", not a null). */
  final: boolean;
}

export interface LinkEvents {
  /** First abscissa where the limiting margin < 0 (or the horizon), null if never within the profile. */
  firstLossX: number | null;
  nullBands: NullBand[];
  /** Abscissa where the aircraft passes beyond the radio horizon, null if never. */
  horizonX: number | null;
  /** Usable limit (see usableLimit), null if usable throughout. */
  usableLimitX: number | null;
  /** Link lost for good: start of the final run with no link (link budget or horizon), null if link at profile end. */
  lostX: number | null;
}

/** Margin with an extra loss applied (e.g. directional pattern loss at another bearing). */
const margin = (s: ProfileSample, off: number) => s.link.marginDb - off;
const bad = (s: ProfileSample, off = 0) => !s.link.los || margin(s, off) < 0;

/** Interpolated abscissa between samples a and b where the margin crosses 0. */
function crossing(a: ProfileSample, b: ProfileSample, horizonRangeM: number, off = 0): number {
  if (a.link.los && b.link.los) {
    const ma = margin(a, off);
    const mb = margin(b, off);
    if (ma === mb) return b.x;
    return a.x + ((b.x - a.x) * ma) / (ma - mb);
  }
  return horizonCrossing(a, b, horizonRangeM);
}

/** Interpolated abscissa between a and b where range crosses the horizon range. */
function horizonCrossing(a: ProfileSample, b: ProfileSample, horizonRangeM: number): number {
  const ra = a.rangeM;
  const rb = b.rangeM;
  if (ra === rb) return b.x;
  const t = Math.min(1, Math.max(0, (horizonRangeM - ra) / (rb - ra)));
  return a.x + (b.x - a.x) * t;
}

/** Find all null bands (contiguous runs with margin < 0 or beyond horizon). */
export function nullBands(profile: Profile, minWidthM = 0, offsetDb = 0): NullBand[] {
  const off = offsetDb;
  const s = profile.samples;
  const h = profile.horizonRangeM;
  const out: NullBand[] = [];
  let i = 0;
  while (i < s.length) {
    const si = s[i]!;
    if (!bad(si, off)) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < s.length && bad(s[j + 1]!, off)) j++;
    const startX = i === 0 ? si.x : crossing(s[i - 1]!, si, h, off);
    const toHorizon = s.slice(i, j + 1).some((q) => !q.link.los);
    const endX = j + 1 < s.length ? crossing(s[j]!, s[j + 1]!, h, off) : s[j]!.x;
    const final = j === s.length - 1;
    if (!toHorizon && endX - startX >= minWidthM) {
      out.push({ startX, endX, widthM: endX - startX, toHorizon, final });
    } else if (toHorizon) {
      // Truncate at the horizon: what lies beyond is "lost", not a null band.
      const hz = horizonX(profile);
      const end = hz ?? endX;
      if (end > startX + 1e-6 && end - startX >= minWidthM) {
        out.push({ startX, endX: end, widthM: end - startX, toHorizon, final });
      }
    }
    i = j + 1;
  }
  return out;
}

/** Abscissa where the aircraft first goes beyond the radio horizon. */
export function horizonX(profile: Profile): number | null {
  const s = profile.samples;
  for (let i = 0; i < s.length; i++) {
    if (s[i]!.rangeM >= profile.horizonRangeM) {
      return i === 0 ? s[0]!.x : horizonCrossing(s[i - 1]!, s[i]!, profile.horizonRangeM);
    }
  }
  return null;
}

/** First abscissa where the limiting margin goes negative (including the horizon). */
export function firstLoss(profile: Profile, offsetDb = 0): number | null {
  const s = profile.samples;
  for (let i = 0; i < s.length; i++) {
    if (bad(s[i]!, offsetDb)) return i === 0 ? s[0]!.x : crossing(s[i - 1]!, s[i]!, profile.horizonRangeM, offsetDb);
  }
  return null;
}

/** Start of the final run without link (never recovers within the profile); null if link at the end. */
export function lostX(profile: Profile, offsetDb = 0): number | null {
  const s = profile.samples;
  if (!s.length || !bad(s[s.length - 1]!, offsetDb)) return null;
  let i = s.length - 1;
  while (i > 0 && bad(s[i - 1]!, offsetDb)) i--;
  return i === 0 ? s[0]!.x : crossing(s[i - 1]!, s[i]!, profile.horizonRangeM, offsetDb);
}

/**
 * Usable limit: find the first window of length windowM in which the fraction of
 * samples with link is below `fraction`; the limit is the last sample with link
 * at or before that window's end. Always ≥ first loss and ≤ horizon.
 */
export function usableLimit(profile: Profile, fraction: number, windowM: number, offsetDb = 0): number | null {
  const off = offsetDb;
  const s = profile.samples;
  if (s.length < 2) return null;
  const step = s[1]!.x - s[0]!.x;
  const n = Math.max(1, Math.round(windowM / step));
  let good = 0;
  for (let i = 0; i < s.length; i++) {
    if (!bad(s[i]!, off)) good++;
    if (i >= n && !bad(s[i - n]!, off)) good--;
    const count = Math.min(i + 1, n);
    if (i + 1 >= n && good / count < fraction) {
      for (let k = i; k >= 0; k--) if (!bad(s[k]!, off)) return s[k]!.x;
      return s[0]!.x;
    }
  }
  return null;
}

export function linkEvents(
  profile: Profile,
  env: Pick<LinkEnv, 'usableFraction' | 'usableWindowM'>,
  offsetDb = 0,
): LinkEvents {
  return {
    firstLossX: firstLoss(profile, offsetDb),
    nullBands: nullBands(profile, 0, offsetDb),
    horizonX: horizonX(profile),
    usableLimitX: usableLimit(profile, env.usableFraction, env.usableWindowM, offsetDb),
    lostX: lostX(profile, offsetDb),
  };
}
