import { nodeCoverage, type Coverage } from './coverage';
import { linkEvents, type LinkEvents } from './events';
import { destination, gdist, initialBearing, type LatLon } from './geo';
import { activeObstacles, nodeShadows, shadowRuns, type NodeShadow, type ShadowRun } from './obstacles';
import { legProfile, type Profile } from './profile';
import type { GroundNode, Leg, Scenario } from './types';

export interface NodeAnalysis {
  node: GroundNode;
  coverage: Coverage;
  /** Link to the aircraft along the leg (x = distance down the leg). */
  leg: Profile;
  legEvents: LinkEvents;
  /** Stretches of the leg shadowed by an obstacle (J > 3 dB). */
  legShadows: ShadowRun[];
  /** Radial shadow sectors behind obstacles, from the node's current position. */
  shadows: NodeShadow[];
}

export interface Analysis {
  leg: Leg;
  legEnd: LatLon;
  nodes: NodeAnalysis[];
  c2: NodeAnalysis | undefined;
}

export function c2Node(s: Scenario): GroundNode | undefined {
  return s.nodes.find((n) => n.role === 'c2') ?? s.nodes[0];
}

export function resolveLeg(s: Scenario): Leg {
  const start = s.leg.startMode === 'c2' ? (c2Node(s)?.position ?? s.leg.customStart) : s.leg.customStart;
  return { start, bearingDeg: s.leg.bearingDeg, lengthM: s.leg.lengthM };
}

/** Set bearing and length so the leg ends at `end` (for dragging the end point). */
export function legToPoint(start: LatLon, end: LatLon): { bearingDeg: number; lengthM: number } {
  return { bearingDeg: initialBearing(start, end), lengthM: gdist(start, end) };
}

/** Everything the map and summary need, from one scenario. Pure. */
export function analyseScenario(s: Scenario): Analysis {
  const leg = resolveLeg(s);
  const obstacles = activeObstacles(s.obstacles ?? []);
  const nodes = s.nodes.map((node): NodeAnalysis => {
    const coverage = nodeCoverage(node, s.air, s.env);
    const lp = legProfile(node, s.air, s.env, leg, { obstacles });
    return {
      node,
      coverage,
      leg: lp,
      legEvents: linkEvents(lp, s.env),
      legShadows: shadowRuns(lp),
      shadows: nodeShadows(node, s.air, s.env, obstacles),
    };
  });
  const c2 = nodes.find((n) => n.node.role === 'c2') ?? nodes[0];
  return { leg, legEnd: destination(leg.start, leg.bearingDeg, leg.lengthM), nodes, c2 };
}
