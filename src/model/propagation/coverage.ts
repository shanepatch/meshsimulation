import { linkEvents, type LinkEvents } from './events';
import { nodePatternLoss } from './budget';
import { rangeProfile, type Profile } from './profile';
import type { AirVehicle, GroundNode, LinkEnv } from './types';

/** Directional coverage is drawn only where pattern loss is below this (spec §6.1). */
export const SECTOR_PATTERN_LIMIT_DB = 10;

export interface CoverageSector {
  /** Centre bearing (deg T) and half-width (deg) of the wedge these events apply to. */
  bearingDeg: number;
  halfWidthDeg: number;
  patternLossDb: number;
  events: LinkEvents;
}

export interface Coverage {
  /** Profile along boresight (directional) or any bearing (omni), with no pattern loss. */
  profile: Profile;
  /** Events with no pattern loss. */
  events: LinkEvents;
  /** True when the sectors cover all 360°. */
  full: boolean;
  sectors: CoverageSector[];
}

/**
 * Coverage around a node. Over the sea, the link vs range is the same on every bearing apart from
 * the horizontal pattern, which is a constant loss per bearing. So the profile is computed once and
 * the events are re-derived for each bearing with that bearing's pattern loss as an offset.
 */
export function nodeCoverage(
  node: GroundNode,
  air: AirVehicle,
  env: LinkEnv,
  opts: { maxM?: number; stepM?: number; sectorStepDeg?: number } = {},
): Coverage {
  const boresight = node.boresightDeg ?? 0;
  const profile = rangeProfile(node, air, env, { maxM: opts.maxM, stepM: opts.stepM, bearingDeg: boresight });
  const events = linkEvents(profile, env);
  if (node.antennaType !== 'directional') {
    return { profile, events, full: true, sectors: [{ bearingDeg: 0, halfWidthDeg: 180, patternLossDb: 0, events }] };
  }
  const step = opts.sectorStepDeg ?? 2;
  const sectors: CoverageSector[] = [];
  for (let off = -180 + step / 2; off < 180; off += step) {
    const bearingDeg = (boresight + off + 360) % 360;
    const loss = nodePatternLoss(node, bearingDeg);
    if (loss >= SECTOR_PATTERN_LIMIT_DB) continue;
    sectors.push({
      bearingDeg,
      halfWidthDeg: step / 2,
      patternLossDb: loss,
      events: loss === 0 ? events : linkEvents(profile, env, loss),
    });
  }
  return { profile, events, full: sectors.length * step >= 360, sectors };
}
