/**
 * Global display units (SPEC §9), copied from the UAS Range Planner and extended with data rates.
 * All model values are SI; convert only at the UI boundary.
 */
export type RangeUnit = 'km' | 'NM';
export type SpeedUnit = 'm/s' | 'kt' | 'km/h';
export type AltUnit = 'm' | 'ft';
export type RateUnit = 'kbit/s' | 'Mbit/s';
export interface UnitPrefs {
  range: RangeUnit;
  speed: SpeedUnit;
  alt: AltUnit;
  rate: RateUnit;
}

const KEY = 'meshsim.units';
const DEFAULTS: UnitPrefs = { range: 'km', speed: 'kt', alt: 'ft', rate: 'kbit/s' };
const listeners: ((u: UnitPrefs) => void)[] = [];

function load(): UnitPrefs {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<UnitPrefs> | null;
    if (j) return { ...DEFAULTS, ...j };
  } catch {
    /* storage unavailable */
  }
  return { ...DEFAULTS };
}

let prefs = load();

export const units = {
  get: (): UnitPrefs => prefs,
  set(p: Partial<UnitPrefs>) {
    prefs = { ...prefs, ...p };
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
      /* ignore */
    }
    for (const fn of listeners) fn(prefs);
  },
  onChange(fn: (u: UnitPrefs) => void) {
    listeners.push(fn);
  },
};

const RANGE_M: Record<RangeUnit, number> = { km: 1000, NM: 1852 };
const SPEED_MPS: Record<SpeedUnit, number> = { 'm/s': 1, kt: 1852 / 3600, 'km/h': 1 / 3.6 };
const ALT_M: Record<AltUnit, number> = { m: 1, ft: 0.3048 };
const RATE_BPS: Record<RateUnit, number> = { 'kbit/s': 1e3, 'Mbit/s': 1e6 };

type Conv = { toDisplay: (v: number) => number; fromDisplay: (v: number) => number };
const conv = (k: number): Conv => ({ toDisplay: (v) => v / k, fromDisplay: (v) => v * k });
/** Converters for numeric fields: SI ↔ display. */
export const rangeConv = (): Conv => conv(RANGE_M[prefs.range]);
export const speedConv = (): Conv => conv(SPEED_MPS[prefs.speed]);
export const altConv = (): Conv => conv(ALT_M[prefs.alt]);
export const rateConv = (): Conv => conv(RATE_BPS[prefs.rate]);

export const toRange = (m: number) => m / RANGE_M[prefs.range];
export const toAlt = (m: number) => m / ALT_M[prefs.alt];
export const fromAlt = (v: number) => v * ALT_M[prefs.alt];
export const toRate = (bps: number) => bps / RATE_BPS[prefs.rate];
