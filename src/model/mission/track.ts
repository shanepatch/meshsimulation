import { G } from '../sea/seaState';
import { destination, gdist, initialBearing, type LatLon } from '../propagation/geo';

/**
 * Tracks (SPEC §3, §7): a node's antenna position against time, piecewise linear in time between points,
 * great-circle in the horizontal and linear in height. Before the first point and after the last the node
 * holds position.
 *
 * Bank (for satellite masking, §6.9a): a coordinated turn at each vertex where the heading changes, flown
 * at a constant turn rate ω (assumed 3°/s, a standard rate-one turn): bank = atan(V·ω/g), held for
 * |Δψ|/ω centred on the vertex, positive for a right turn. The track itself is not rounded (the turn
 * radius V/ω ≈ 300 m at 16 m/s is negligible for link geometry).
 */
export interface TrackPoint {
  tS: number;
  lat: number;
  lon: number;
  /** Antenna height (m): AMSL for UAVs, above the waterline for ships. */
  altM: number;
}
export interface Track {
  points: TrackPoint[];
}
export interface TrackState {
  position: LatLon;
  altM: number;
  headingDeg: number;
  bankDeg: number;
  /** Horizontal speed (m/s). */
  speedMps: number;
}

export const DEFAULT_TURN_RATE_DEG_S = 3;
const RAD = Math.PI / 180;

function segment(tr: Track, t: number): number {
  const p = tr.points;
  let i = 0;
  while (i < p.length - 2 && t > p[i + 1]!.tS) i++;
  return i;
}

/** Heading of segment i; for a stationary segment, the nearest moving segment's heading before it, else after. */
function segHeading(p: TrackPoint[], i: number): number | null {
  const a = p[i]!;
  const b = p[i + 1]!;
  return gdist(a, b) > 0.5 ? initialBearing(a, b) : null;
}
function headingAt(p: TrackPoint[], i: number): number {
  for (let k = i; k >= 0; k--) {
    const h = segHeading(p, k);
    if (h !== null) return h;
  }
  for (let k = i + 1; k < p.length - 1; k++) {
    const h = segHeading(p, k);
    if (h !== null) return h;
  }
  return 0;
}

export function sampleTrack(tr: Track, t: number, turnRateDegS = DEFAULT_TURN_RATE_DEG_S): TrackState {
  const p = tr.points;
  if (p.length === 0) throw new Error('Empty track');
  if (p.length === 1 || t <= p[0]!.tS) {
    const q = p[0]!;
    return { position: { lat: q.lat, lon: q.lon }, altM: q.altM, headingDeg: p.length > 1 ? headingAt(p, 0) : 0, bankDeg: 0, speedMps: 0 };
  }
  const last = p[p.length - 1]!;
  if (t >= last.tS) return { position: { lat: last.lat, lon: last.lon }, altM: last.altM, headingDeg: headingAt(p, p.length - 2), bankDeg: 0, speedMps: 0 };
  const i = segment(tr, t);
  const a = p[i]!;
  const b = p[i + 1]!;
  const dt = b.tS - a.tS;
  const f = dt > 0 ? (t - a.tS) / dt : 1;
  const d = gdist(a, b);
  const brg = d > 0.5 ? initialBearing(a, b) : headingAt(p, i);
  const position = d > 0.5 ? destination(a, brg, d * f) : { lat: a.lat, lon: a.lon };
  const speed = dt > 0 ? d / dt : 0;
  return { position, altM: a.altM + (b.altM - a.altM) * f, headingDeg: brg, bankDeg: bankAt(p, t, turnRateDegS), speedMps: speed };
}

/** Bank angle in a coordinated turn around the nearest vertex whose heading changes (0 elsewhere). */
function bankAt(p: TrackPoint[], t: number, omegaDegS: number): number {
  for (let k = 1; k < p.length - 1; k++) {
    const h0 = segHeading(p, k - 1);
    const h1 = segHeading(p, k);
    if (h0 === null || h1 === null) continue;
    const dpsi = ((h1 - h0 + 540) % 360) - 180;
    if (Math.abs(dpsi) < 1) continue;
    const half = Math.abs(dpsi) / omegaDegS / 2;
    if (Math.abs(t - p[k]!.tS) <= half) {
      const v = (gdist(p[k - 1]!, p[k]!) / Math.max(1e-9, p[k]!.tS - p[k - 1]!.tS) + gdist(p[k]!, p[k + 1]!) / Math.max(1e-9, p[k + 1]!.tS - p[k]!.tS)) / 2;
      return (Math.sign(dpsi) * Math.atan((v * omegaDegS * RAD) / G)) / RAD;
    }
  }
  return 0;
}

/** Constant-velocity track (a steaming ship): from `start` on `courseDeg` at `speedMps`, for `durationS`. */
export function steadyTrack(start: LatLon, altM: number, courseDeg: number, speedMps: number, durationS: number): Track {
  const end = destination(start, courseDeg, speedMps * durationS);
  return { points: [{ tS: 0, ...start, altM }, { tS: durationS, lat: end.lat, lon: end.lon, altM }] };
}
