import type { Analysis, NodeAnalysis } from './analyse';
import { destination, initialBearing, type LatLon } from './geo';
import { rangeAtX } from './profile';
import type { Leg } from './types';

/** Point on the leg at distance x (m) from its start. */
export function legPoint(leg: Leg, x: number): LatLon {
  return destination(leg.start, leg.bearingDeg, x);
}

export type LegEventKind = 'first-loss' | 'null' | 'usable' | 'horizon' | 'lost' | 'shadow';

export interface LegEventRow {
  nodeId: string;
  nodeName: string;
  isC2: boolean;
  kind: LegEventKind;
  /** Distance down the leg (m); endX for bands/runs. */
  startX: number;
  endX?: number;
  /** Range (m) and bearing (deg T) from the node at startX. */
  rangeM: number;
  bearingDeg: number;
  /** Time spent in the band at the set ground speed (s). */
  durationS?: number;
  obstacle?: string;
  lossDb?: number;
  /** C2 link becomes patchy or is lost: RTH trigger (spec §6.3). */
  critical: boolean;
}

/** Event table (spec §6.3): every node's events along the leg, sorted by distance down the leg. */
export function legEventRows(a: Analysis, groundSpeedMps: number): LegEventRow[] {
  const rows: LegEventRow[] = [];
  const L = a.leg.lengthM;
  for (const na of a.nodes) rows.push(...nodeRows(a, na, L, groundSpeedMps));
  const order: Record<LegEventKind, number> = { 'first-loss': 0, null: 1, shadow: 2, usable: 3, lost: 4, horizon: 5 };
  return rows.sort((p, q) => p.startX - q.startX || order[p.kind] - order[q.kind]);
}

function nodeRows(a: Analysis, na: NodeAnalysis, L: number, gs: number): LegEventRow[] {
  const isC2 = a.c2?.node.id === na.node.id;
  const ev = na.legEvents;
  const at = (x: number) => {
    const p = legPoint(a.leg, x);
    return { rangeM: rangeAtX(na.leg, x) ?? 0, bearingDeg: initialBearing(na.node.position, p) };
  };
  const base = { nodeId: na.node.id, nodeName: na.node.name, isC2 };
  const out: LegEventRow[] = [];
  const within = (x: number | null): x is number => x !== null && x <= L + 1;

  if (within(ev.firstLossX)) out.push({ ...base, kind: 'first-loss', startX: ev.firstLossX, ...at(ev.firstLossX), critical: isC2 });
  for (const b of ev.nullBands) {
    if (b.final || !within(b.startX)) continue;
    const end = Math.min(b.endX, L);
    out.push({ ...base, kind: 'null', startX: b.startX, endX: end, ...at(b.startX), durationS: (end - b.startX) / gs, critical: false });
  }
  if (within(ev.usableLimitX)) out.push({ ...base, kind: 'usable', startX: ev.usableLimitX, ...at(ev.usableLimitX), critical: isC2 });
  const lostAtHorizon = ev.lostX !== null && ev.horizonX !== null && Math.abs(ev.lostX - ev.horizonX) < 500;
  if (within(ev.lostX)) out.push({ ...base, kind: 'lost', startX: ev.lostX, ...at(ev.lostX), critical: isC2 });
  if (within(ev.horizonX) && !lostAtHorizon) out.push({ ...base, kind: 'horizon', startX: ev.horizonX, ...at(ev.horizonX), critical: false });
  for (const r of na.legShadows) {
    out.push({ ...base, kind: 'shadow', startX: r.startX, endX: r.endX, ...at(r.startX), durationS: (r.endX - r.startX) / gs, obstacle: r.obstacle, lossDb: r.maxLossDb, critical: false });
  }
  return out;
}
