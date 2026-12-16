import { toAlt, toRange, toRate, units } from './units';

/** Display formatting (copied from the UAS Range Planner, plus data rates, latency and ratios). */
const ok = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);

export const dist = (m: number | null | undefined, dp = 1): string => (ok(m) ? `${toRange(m).toFixed(dp)} ${units.get().range}` : '—');
export const distN = (m: number | null | undefined, dp = 1): string => (ok(m) ? toRange(m).toFixed(dp) : '—');
export const alt = (m: number): string => `${Math.round(toAlt(m)).toLocaleString('en-AU')} ${units.get().alt}`;
export const speed = (mps: number): string => {
  const u = units.get().speed;
  const f = u === 'm/s' ? 1 : u === 'kt' ? 3600 / 1852 : 3.6;
  return `${(mps * f).toFixed(u === 'm/s' ? 1 : 0)} ${u}`;
};
/** Data rate in the selected unit: 3 significant figures. */
export const rate = (bps: number | null | undefined): string => {
  if (bps === Infinity) return 'unlimited';
  if (!ok(bps)) return '—';
  const v = toRate(bps);
  const dp = v === 0 ? 0 : Math.max(0, 2 - Math.floor(Math.log10(Math.abs(v))));
  return `${v.toFixed(Math.min(dp, 3))} ${units.get().rate}`;
};
export const db = (v: number, dp = 1): string => (Number.isFinite(v) ? `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(dp)} dB` : '—');
export const dbm = (v: number, dp = 1): string => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(dp)} dBm` : '—');
export const deg = (v: number): string => `${String(Math.round(v) % 360).padStart(3, '0')}°T`;
export const ms = (s: number): string => (Number.isFinite(s) ? (s < 1 ? `${Math.round(s * 1000)} ms` : `${s.toFixed(2)} s`) : '∞');
export const times = (x: number, dp = 2): string => (x === Infinity ? '∞' : Number.isFinite(x) ? `${x.toFixed(dp)}×` : '—');
export const pct = (x: number, dp = 0): string => (Number.isFinite(x) ? `${(x * 100).toFixed(dp)} %` : '—');

export function dms(v: number, pos: string, neg: string): string {
  const a = Math.abs(v);
  const d = Math.floor(a);
  const mf = (a - d) * 60;
  const m = Math.floor(mf);
  const s = (mf - m) * 60;
  return `${d}°${String(m).padStart(2, '0')}′${s.toFixed(1).padStart(4, '0')}″${v < 0 ? neg : pos}`;
}
/** Mission time as h:mm:ss. */
export const hms = (s: number): string => {
  if (!Number.isFinite(s)) return '—';
  const t = Math.round(s);
  return `${Math.floor(t / 3600)}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
/** Duration as hours with 2 decimals. */
export const hours = (s: number): string => (Number.isFinite(s) ? `${(s / 3600).toFixed(2)} h` : '—');
