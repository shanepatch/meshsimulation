import { destination, initialBearing, type LatLon } from '../propagation/geo';
import type { Library } from '../scenario/library';
import type { Scenario } from '../scenario/types';
import type { DouglasSeaState } from '../sea/seaState';
import { runMission, type MissionSummary } from './run';

/**
 * Parameter sweeps (SPEC §7): run the mission for every value (1-D) or pair of values (2-D) of numeric
 * inputs and report the mission metrics. Same seed for every cell, so cells differ only by the swept inputs.
 * Sweeps default to a coarser time step than single runs (30 s, see `SWEEP_STEP_S`).
 */
export type SweepParam =
  | { kind: 'cruiseAlt' }
  | { kind: 'hoverAlt' }
  | { kind: 'nodeHeight'; nodeId: string }
  | { kind: 'seaState' }
  | { kind: 'kFactor' }
  | { kind: 'bandwidth' }
  | { kind: 'receiveDistance' };

export interface SweepAxis {
  param: SweepParam;
  values: number[];
}
export interface SweepCell {
  x: number;
  y: number | null;
  summary: Omit<MissionSummary, 'phases' | 'linkCache'> | null;
  error?: string;
}
export interface SweepResult {
  x: SweepAxis;
  y: SweepAxis | null;
  cells: SweepCell[];
  stepS: number;
  seed: number;
  stopped: boolean;
  elapsedMs: number;
}

export const SWEEP_STEP_S = 30;

/** A copy of the scenario with one input set (SI units; sea state is the Douglas number, bandwidth in Hz). */
export function applySweepParam(s: Scenario, p: SweepParam, v: number): Scenario {
  const c: Scenario = structuredClone(s);
  switch (p.kind) {
    case 'cruiseAlt':
      if (!c.mission) throw new Error('Cruise altitude needs a mission');
      c.mission.cruiseAltM = v;
      break;
    case 'hoverAlt':
      if (!c.mission) throw new Error('Hover altitude needs a mission');
      c.mission.hoverAltM = v;
      break;
    case 'nodeHeight': {
      const n = c.nodes.find((x) => x.id === p.nodeId);
      if (!n) throw new Error(`Unknown node ${p.nodeId}`);
      n.antennaHeightM = v;
      break;
    }
    case 'seaState':
      if (!Number.isInteger(v) || v < 0 || v > 9) throw new Error(`Sea state ${v} is not 0–9`);
      c.env.seaState = v as DouglasSeaState;
      break;
    case 'kFactor':
      c.env.kFactor = v;
      break;
    case 'bandwidth':
      c.env.bandwidthHz = v;
      break;
    case 'receiveDistance': {
      // Move the receiving node along the launch → receive bearing so it sits v metres from the launch node.
      if (!c.mission) throw new Error('Ship separation needs a mission');
      const a = c.nodes.find((x) => x.id === c.mission!.launchId)!;
      const b = c.nodes.find((x) => x.id === c.mission!.receiveId)!;
      b.position = moveTo(a.position, b.position, v);
      break;
    }
  }
  return c;
}

function moveTo(from: LatLon, toward: LatLon, d: number): LatLon {
  return destination(from, initialBearing(from, toward), d);
}

export function runSweep(
  s: Scenario,
  lib: Pick<Library, 'modes' | 'numerology'>,
  x: SweepAxis,
  y: SweepAxis | null,
  o: { stepS?: number; onProgress?: (f: number) => void; shouldStop?: () => boolean } = {},
): SweepResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const stepS = o.stepS ?? SWEEP_STEP_S;
  const ys: (number | null)[] = y ? y.values : [null];
  const total = x.values.length * ys.length;
  const cells: SweepCell[] = [];
  let stopped = false;
  outer: for (const yv of ys)
    for (const xv of x.values) {
      if (o.shouldStop?.()) {
        stopped = true;
        break outer;
      }
      try {
        let sc = applySweepParam(s, x.param, xv);
        if (y && yv !== null) sc = applySweepParam(sc, y.param, yv);
        const r = runMission(sc, lib, { stepS });
        const { phases: _p, linkCache: _l, ...summary } = r.summary;
        cells.push({ x: xv, y: yv, summary });
      } catch (e) {
        cells.push({ x: xv, y: yv, summary: null, error: e instanceof Error ? e.message : String(e) });
      }
      o.onProgress?.(cells.length / total);
    }
  return { x, y, cells, stepS, seed: s.seed ?? 1, stopped, elapsedMs: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0 };
}

/** `count` evenly spaced values from `from` to `to` inclusive (integers when `integer`, duplicates removed). */
export function sweepValues(from: number, to: number, count: number, integer = false): number[] {
  const n = Math.max(1, Math.floor(count));
  const v = n === 1 ? [from] : Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));
  return integer ? [...new Set(v.map((x) => Math.round(x)))] : v;
}

/** The metrics a sweep can show, from the mission summary. */
export const SWEEP_METRICS = {
  fractionC2Met: { label: 'C2 requirement met (fraction of time)', get: (s: SweepCell['summary']) => s?.fractionC2Met ?? NaN },
  minC2Margin: { label: 'Minimum C2 margin over the mission (×)', get: (s: SweepCell['summary']) => s?.minC2Margin ?? NaN },
  fractionVideoMet: { label: 'Video minimum met (fraction of time)', get: (s: SweepCell['summary']) => s?.fractionVideoMet ?? NaN },
  c2OnBackhaulFraction: { label: 'C2 via satellite (fraction of time)', get: (s: SweepCell['summary']) => (s ? s.c2OnBackhaulS / s.durationS : NaN) },
} as const;
export type SweepMetric = keyof typeof SWEEP_METRICS;
