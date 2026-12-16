import type { SatOrbit, SatService } from './backhaul';

/**
 * Convert the satellite preset file (public/data/presets/satellite.json, `{value, source}` per field) into
 * model services. The caller loads the JSON (fetch in the app, import in tests), so the model stays I/O-free.
 * A null rate means "not limiting" (Infinity).
 */
type V<T> = { value: T; source: string };
export interface SatServicePreset {
  id: string;
  label: string;
  orbit: string;
  satLonDeg?: V<number>;
  gateway?: { label: string; latDeg: V<number>; lonDeg: V<number>; altM: V<number> };
  processingS: V<number>;
  passDelayS?: V<number>;
  upBps: V<number | null>;
  downBps: V<number | null>;
  availability: V<number>;
  minElevationDeg: V<number>;
  outagesPerHour?: V<number>;
  outageMeanS?: V<number>;
}

export function serviceFromPreset(p: SatServicePreset): SatService {
  if (p.orbit !== 'GEO' && p.orbit !== 'LEO' && p.orbit !== 'terrestrial') throw new Error(`${p.id}: unknown orbit ${p.orbit}`);
  const s: SatService = {
    id: p.id,
    label: p.label,
    orbit: p.orbit as SatOrbit,
    processingS: p.processingS.value,
    upBps: p.upBps.value ?? Infinity,
    downBps: p.downBps.value ?? Infinity,
    availability: p.availability.value,
    minElevationDeg: p.minElevationDeg.value,
  };
  if (p.satLonDeg) s.satLonDeg = p.satLonDeg.value;
  if (p.gateway) s.gateway = { latDeg: p.gateway.latDeg.value, lonDeg: p.gateway.lonDeg.value, altM: p.gateway.altM.value };
  if (p.passDelayS) s.passDelayS = p.passDelayS.value;
  if (p.outagesPerHour) s.outagesPerHour = p.outagesPerHour.value;
  if (p.outageMeanS) s.outageMeanS = p.outageMeanS.value;
  return s;
}
