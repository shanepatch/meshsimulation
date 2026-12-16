import { destination, gdist, type LatLon } from '../propagation/geo';
import type { Track, TrackPoint } from './track';

/**
 * Mission template: logistics delivery to a ship (SPEC §7, §7.1). The UAV (a VTOL) lifts off the launch
 * ship's deck, climbs vertically to cruise height, flies to the receiving ship (intercepting it if it is
 * moving), descends to the hover height to lower the load on a strop (or to the deck to land), holds for
 * the delivery period, climbs, flies back to the launch ship and lands.
 *
 * Heights are antenna heights (UAV altitude above sea level). Vertical legs at the climb/descent rate
 * (assumed). The ships' positions over time come from `shipAt`.
 */
export interface LogisticsParams {
  cruiseAltM: number;
  deckAltM: number;
  delivery: 'hover' | 'land';
  hoverAltM: number;
  holdS: number;
  cruiseSpeedMps: number;
  verticalSpeedMps: number;
  returnToLaunch: boolean;
}

export interface Phase {
  name: string;
  t0: number;
  t1: number;
}
export interface LogisticsPlan {
  track: Track;
  phases: Phase[];
  durationS: number;
  /** Horizontal distance flown (m). */
  distanceM: number;
}

/** Time to reach a moving target from `from` at speed v, starting at t0 (fixed-point iteration). */
function intercept(from: LatLon, t0: number, v: number, target: (t: number) => LatLon): { t: number; at: LatLon } {
  let t = t0 + gdist(from, target(t0)) / v;
  for (let k = 0; k < 50; k++) {
    const tn = t0 + gdist(from, target(t)) / v;
    if (Math.abs(tn - t) < 1e-3) {
      t = tn;
      break;
    }
    t = tn;
  }
  return { t, at: target(t) };
}

export function logisticsPlan(p: LogisticsParams, launchAt: (t: number) => LatLon, receiveAt: (t: number) => LatLon): LogisticsPlan {
  const pts: TrackPoint[] = [];
  const phases: Phase[] = [];
  let t = 0;
  let pos = launchAt(0);
  let dist = 0;
  const add = (alt: number) => pts.push({ tS: t, lat: pos.lat, lon: pos.lon, altM: alt });
  const vertical = (name: string, from: number, to: number) => {
    const t0 = t;
    t += Math.abs(to - from) / p.verticalSpeedMps;
    add(to);
    phases.push({ name, t0, t1: t });
  };
  const cruise = (name: string, target: (t: number) => LatLon) => {
    const t0 = t;
    const r = intercept(pos, t, p.cruiseSpeedMps, target);
    dist += gdist(pos, r.at);
    t = r.t;
    pos = r.at;
    add(p.cruiseAltM);
    phases.push({ name, t0, t1: t });
  };
  add(p.deckAltM);
  vertical('Climb from launch deck', p.deckAltM, p.cruiseAltM);
  cruise('Cruise to receiving ship', receiveAt);
  const low = p.delivery === 'hover' ? p.hoverAltM : p.deckAltM;
  vertical(p.delivery === 'hover' ? 'Descend to hover' : 'Descend to deck', p.cruiseAltM, low);
  // Hold over (or on) the receiving ship; it may move meanwhile.
  {
    const t0 = t;
    const steps = Math.max(1, Math.ceil(p.holdS / 60));
    for (let k = 1; k <= steps; k++) {
      t = t0 + (p.holdS * k) / steps;
      pos = receiveAt(t);
      add(low);
    }
    phases.push({ name: p.delivery === 'hover' ? 'Hover: lower the load' : 'On deck: unload', t0, t1: t });
  }
  vertical('Climb', low, p.cruiseAltM);
  if (p.returnToLaunch) {
    cruise('Return to launch ship', launchAt);
    vertical('Land on launch deck', p.cruiseAltM, p.deckAltM);
  }
  return { track: { points: pts }, phases, durationS: t, distanceM: dist };
}

/** Straight-line position helper for a ship on a steady course (start, course, speed). */
export function steadyPosition(start: LatLon, courseDeg: number, speedMps: number): (t: number) => LatLon {
  return (t) => (speedMps > 0 ? destination(start, courseDeg, speedMps * t) : start);
}
