import { resolveLeg } from './analyse';
import { activeObstacles } from './obstacles';
import { legProfile } from './profile';
import type { Scenario } from './types';

export interface AltitudeSweep {
  /** Distance down the leg (m), one per column. */
  xs: number[];
  /** Altitudes AMSL (m), one per row, ascending. */
  alts: number[];
  /** Per node id: limiting margin (dB), row-major [row * xs.length + col]; NaN beyond the horizon. */
  margins: Map<string, Float32Array>;
}

/** Margin vs distance down the leg and altitude, for every node (spec §6.2 chart 3). */
export function altitudeSweep(s: Scenario, alts: number[], stepM = 250): AltitudeSweep {
  const leg = resolveLeg(s);
  const obstacles = activeObstacles(s.obstacles ?? []);
  const cols = Math.floor(leg.lengthM / stepM) + 1;
  const xs = Array.from({ length: cols }, (_, i) => i * stepM);
  const margins = new Map<string, Float32Array>();
  for (const node of s.nodes) {
    const grid = new Float32Array(alts.length * cols);
    alts.forEach((h, row) => {
      const p = legProfile(node, { ...s.air, altitudeAmslM: h }, s.env, leg, { stepM, obstacles });
      for (let c = 0; c < cols; c++) {
        const smp = p.samples[c];
        grid[row * cols + c] = smp && smp.link.los ? smp.link.marginDb : NaN;
      }
    });
    margins.set(node.id, grid);
  }
  return { xs, alts, margins };
}
