import { DEG, R_E } from './constants';

export interface LatLon {
  lat: number;
  lon: number;
}

/** Great-circle (haversine) distance in metres. */
export function gdist(a: LatLon, b: LatLon): number {
  const p1 = a.lat * DEG;
  const p2 = b.lat * DEG;
  const dl = (b.lon - a.lon) * DEG;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R_E * Math.asin(Math.sqrt(h));
}

/** Initial great-circle bearing from a to b, degrees true [0, 360). */
export function initialBearing(a: LatLon, b: LatLon): number {
  const p1 = a.lat * DEG;
  const p2 = b.lat * DEG;
  const dl = (b.lon - a.lon) * DEG;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) / DEG + 360) % 360;
}

/** Destination point from start on an initial bearing (deg T) after distM metres. */
export function destination(start: LatLon, bearingDeg: number, distM: number): LatLon {
  const la = start.lat * DEG;
  const lo = start.lon * DEG;
  const b = bearingDeg * DEG;
  const d = distM / R_E;
  const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
  const lo2 =
    lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
  return { lat: la2 / DEG, lon: lo2 / DEG };
}

/** Smallest signed angle a − b, in degrees (−180, 180]. */
export function angleDiff(a: number, b: number): number {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}
