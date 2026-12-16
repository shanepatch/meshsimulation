/**
 * Satellite geometry (SPEC §6.9). Spherical earth (equatorial radius) and a circular geostationary orbit;
 * the error against WGS-84 is a few km in slant range, i.e. ≈ 0.01 ms of delay, far below the processing
 * delay uncertainty. Angles in degrees at the interface, distances in m.
 */
export const C_MPS = 299_792_458;
export const EARTH_RADIUS_M = 6_378_137;
/** Geostationary orbit radius (m): (μ·T²/4π²)^(1/3) with T = one sidereal day. */
export const GEO_RADIUS_M = 42_164_172;

const RAD = Math.PI / 180;

export interface GeoPosition {
  latDeg: number;
  lonDeg: number;
  /** Height above mean sea level (m). */
  altM: number;
}

export interface LookAngles {
  slantM: number;
  /** Elevation above the local horizontal plane. */
  elevationDeg: number;
  /** True azimuth, 0 = north, clockwise, 0–360. */
  azimuthDeg: number;
  /** Unit vector to the satellite in local east-north-up axes. */
  enu: [number, number, number];
}

function ecef(latDeg: number, lonDeg: number, r: number): [number, number, number] {
  const la = latDeg * RAD;
  const lo = lonDeg * RAD;
  return [r * Math.cos(la) * Math.cos(lo), r * Math.cos(la) * Math.sin(lo), r * Math.sin(la)];
}

/** Look angles from a point to a geostationary satellite at `satLonDeg`. */
export function geoLook(p: GeoPosition, satLonDeg: number): LookAngles {
  const t = ecef(p.latDeg, p.lonDeg, EARTH_RADIUS_M + p.altM);
  const s = ecef(0, satLonDeg, GEO_RADIUS_M);
  const d = [s[0] - t[0], s[1] - t[1], s[2] - t[2]] as const;
  const slant = Math.hypot(d[0], d[1], d[2]);
  const la = p.latDeg * RAD;
  const lo = p.lonDeg * RAD;
  // Local axes at the terminal.
  const e = [-Math.sin(lo), Math.cos(lo), 0];
  const n = [-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)];
  const u = [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
  const dot = (a: readonly number[]) => (a[0]! * d[0] + a[1]! * d[1] + a[2]! * d[2]) / slant;
  const enu: [number, number, number] = [dot(e), dot(n), dot(u)];
  const az = Math.atan2(enu[0], enu[1]) / RAD;
  return { slantM: slant, elevationDeg: Math.asin(Math.min(1, Math.max(-1, enu[2]))) / RAD, azimuthDeg: (az + 360) % 360, enu };
}

/**
 * Elevation of the satellite above the airframe's antenna plane (a top-mounted antenna), for a heading and
 * a bank angle φ (positive = right wing down). Body "up" = cos φ·up + sin φ·right, right = (cos ψ, −sin ψ, 0)
 * in ENU for heading ψ. Pitch is ignored (small for a VTOL in cruise; stated in SPEC §6.9a).
 */
export function bodyElevationDeg(enu: readonly [number, number, number], headingDeg: number, bankDeg: number): number {
  const psi = headingDeg * RAD;
  const phi = bankDeg * RAD;
  const right = [Math.cos(psi), -Math.sin(psi), 0];
  const up = [0, 0, 1];
  const bodyUp = up.map((x, i) => Math.cos(phi) * x + Math.sin(phi) * right[i]!);
  const s = enu[0] * bodyUp[0]! + enu[1] * bodyUp[1]! + enu[2] * bodyUp[2]!;
  return Math.asin(Math.max(-1, Math.min(1, s))) / RAD;
}

/** Masking sector relative to the platform's heading (e.g. a ship's superstructure). */
export interface MaskSector {
  /** Relative bearing range, degrees clockwise from the bow; may wrap through 0. */
  fromDeg: number;
  toDeg: number;
  /** Blocked below this elevation. */
  maxElevationDeg: number;
  label?: string;
}

export function inSector(relAzDeg: number, s: MaskSector): boolean {
  const a = ((relAzDeg % 360) + 360) % 360;
  const f = ((s.fromDeg % 360) + 360) % 360;
  const t = ((s.toDeg % 360) + 360) % 360;
  return f <= t ? a >= f && a <= t : a >= f || a <= t;
}
