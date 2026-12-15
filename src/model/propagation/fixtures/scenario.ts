import type { ObstacleDef, Scenario } from '../types';
import { DEFAULT_OBSTACLES } from './obstacles';
import { beecroft, bellambi, env, leg, phoenix } from './nmp1983';

/** Fresh copy of the NMP1983 default scenario. */
export function defaultScenario(obstacles: readonly ObstacleDef[] = DEFAULT_OBSTACLES): Scenario {
  return structuredClone({
    version: 1,
    nodes: [
      { ...beecroft, presetId: 'blusdr-30' },
      { ...bellambi, presetId: 'blusdr-90' },
    ],
    air: { ...phoenix, presetId: 'blusdr-30' },
    leg: { startMode: 'c2', customStart: leg.start, bearingDeg: leg.bearingDeg, lengthM: leg.lengthM },
    env: { ...env, thresholdPresetId: 'qpsk-2m5' },
    obstacles: [...obstacles],
  });
}
