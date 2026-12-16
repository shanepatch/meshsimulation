import type { Flag } from '../mesh/requirements';
import { c2RoundTrips } from '../mesh/allocate';
import type { LpSolver } from '../mesh/ideal';
import { destination, type LatLon } from '../propagation/geo';
import { analyseScenario, type LinkCache, type ScenarioAnalysis } from '../scenario/analyse';
import type { Library } from '../scenario/library';
import type { LogisticsMission, Scenario, ScenarioNode } from '../scenario/types';
import { logisticsPlan, type LogisticsPlan, type Phase } from './logistics';
import { mulberry32 } from './random';
import { sampleTrack, type TrackState } from './track';

/**
 * Time stepping (SPEC §7, M6). At each step: move the nodes (mission track for the UAV, steady course for
 * ships with a velocity), recompute links (§5.3, cached when both ends are unchanged), routes and allocation
 * (§6.6–6.7, satellite §6.9), and record whether each requirement is met.
 *
 * - UAV bank in turns feeds its satellite attachment (airframe masking, §6.9a).
 * - LEO handover outages (assumed model): Poisson arrivals at `outagesPerHour`, exponentially distributed
 *   durations with mean `outageMeanS`, drawn from the scenario's seed. During an outage the node has no
 *   internet attachment.
 * - The ideal LP (§6.6) is not solved per step unless `ideal` is set (it is the slow part).
 */
export interface RunOptions {
  solver?: LpSolver;
  /** Solve the ideal LP at every step (needs `solver`). Default false. */
  ideal?: boolean;
  /** Override the mission's time step (s), e.g. coarser for sweeps. */
  stepS?: number;
  onProgress?: (fraction: number) => void;
  shouldStop?: () => boolean;
  /** Keep the full per-step analysis (large); default false. */
  keepAnalyses?: boolean;
}

export interface Outage {
  nodeId: string;
  serviceId: string;
  t0: number;
  t1: number;
}

export interface StepLink {
  aId: string;
  bId: string;
  distanceM: number;
  abMeanSnrDb: number;
  baMeanSnrDb: number;
  abRate95Bps: number;
  baRate95Bps: number;
  abMode95: string | null;
  baMode95: string | null;
}
export interface StepFlow {
  id: string;
  routed: boolean;
  deliveredBps: number;
  achievableBps: number;
  latencyS: number;
  hops: number;
  viaBackhaul: boolean;
  redundantOf?: string;
}
export interface MissionStep {
  tS: number;
  phase: string;
  uav: TrackState;
  positions: { id: string; lat: number; lon: number; altM: number }[];
  c2Margin: number;
  /** Worst C2 round trip over the C2 flows (best redundant copy); ∞ when a C2 flow has no route. */
  c2RoundTripS: number;
  c2Met: boolean;
  videoMet: boolean;
  /** Any C2 flow (primary copy) routed over satellite or internet backhaul. */
  c2ViaBackhaul: boolean;
  flags: Pick<Flag, 'kind' | 'flowId' | 'value' | 'limit'>[];
  flows: StepFlow[];
  links: StepLink[];
  /** Nodes whose satellite attachment is in a handover outage at this step. */
  satOutage: string[];
  /** Nodes whose satellite is not visible (geometry or masking). */
  satMasked: string[];
  idealC2Margin?: number;
  analysis?: ScenarioAnalysis;
}

export interface PhaseSummary {
  name: string;
  t0: number;
  t1: number;
  steps: number;
  fractionC2Met: number;
  fractionVideoMet: number;
  minC2Margin: number;
}
export interface EnduranceCheck {
  durationS: number;
  usableEnduranceS: number;
  distanceM: number;
  usableRangeM: number;
  ok: boolean;
  messages: string[];
}
export interface MissionSummary {
  steps: number;
  stepS: number;
  durationS: number;
  fractionC2Met: number;
  fractionVideoMet: number;
  minC2Margin: number;
  minC2MarginAtS: number;
  maxC2RoundTripS: number;
  /** Time (s, step-weighted) with C2 on satellite or internet backhaul. */
  c2OnBackhaulS: number;
  phases: PhaseSummary[];
  endurance: EnduranceCheck;
  linkCache: { hits: number; misses: number };
  elapsedMs: number;
}
export interface MissionResult {
  seed: number;
  plan: LogisticsPlan;
  steps: MissionStep[];
  outages: Outage[];
  summary: MissionSummary;
  stopped: boolean;
}

/** Seeded LEO handover outages for every node whose service has an outage rate, over [0, durationS]. */
export function drawOutages(s: Scenario, durationS: number, seed: number): Outage[] {
  const rnd = mulberry32(seed);
  const exp = (mean: number) => -mean * Math.log(1 - rnd());
  const out: Outage[] = [];
  for (const n of s.nodes) {
    if (!n.sat) continue;
    const svc = s.satellite.services.find((x) => x.id === n.sat!.serviceId);
    if (!svc || svc.orbit !== 'LEO' || !svc.outagesPerHour || !svc.outageMeanS) continue;
    const meanGap = 3600 / svc.outagesPerHour;
    let t = exp(meanGap);
    while (t < durationS) {
      const d = exp(svc.outageMeanS);
      out.push({ nodeId: n.id, serviceId: svc.id, t0: t, t1: t + d });
      t += d + exp(meanGap);
    }
  }
  return out;
}

/** Position of a node at time t: start position moved along its steady course (if any). */
export function nodePositionAt(n: ScenarioNode, t: number): LatLon {
  const v = n.velocity;
  return v && v.speedMps > 0 ? destination(n.position, v.courseDeg, v.speedMps * t) : n.position;
}

export function missionPlan(s: Scenario): LogisticsPlan {
  const m = s.mission;
  if (!m) throw new Error('Scenario has no mission');
  const node = (id: string) => {
    const n = s.nodes.find((x) => x.id === id);
    if (!n) throw new Error(`Mission: unknown node ${id}`);
    return n;
  };
  node(m.uavId);
  const launch = node(m.launchId);
  const recv = node(m.receiveId);
  return logisticsPlan(
    { cruiseAltM: m.cruiseAltM, deckAltM: m.deckAltM, delivery: m.delivery, hoverAltM: m.hoverAltM, holdS: m.holdS, cruiseSpeedMps: m.cruiseSpeedMps, verticalSpeedMps: m.verticalSpeedMps, returnToLaunch: m.returnToLaunch },
    (t) => nodePositionAt(launch, t),
    (t) => nodePositionAt(recv, t),
  );
}

export function enduranceCheck(m: LogisticsMission, plan: LogisticsPlan): EnduranceCheck {
  const f = 1 - m.landingReserveFraction;
  const usableEnduranceS = m.enduranceS * f;
  const usableRangeM = m.maxRangeM * f;
  const messages: string[] = [];
  if (plan.durationS > usableEnduranceS)
    messages.push(`Mission time ${(plan.durationS / 3600).toFixed(2)} h exceeds usable endurance ${(usableEnduranceS / 3600).toFixed(2)} h (${Math.round(m.landingReserveFraction * 100)} % landing reserve)`);
  if (plan.distanceM > usableRangeM)
    messages.push(`Mission distance ${(plan.distanceM / 1e3).toFixed(1)} km exceeds usable range ${(usableRangeM / 1e3).toFixed(1)} km (${Math.round(m.landingReserveFraction * 100)} % landing reserve)`);
  return { durationS: plan.durationS, usableEnduranceS, distanceM: plan.distanceM, usableRangeM, ok: messages.length === 0, messages };
}

const C2_KINDS = new Set(['c2-margin', 'c2-round-trip', 'failsafe']);

function phaseAt(phases: Phase[], t: number): string {
  for (const p of phases) if (t >= p.t0 && t <= p.t1) return p.name;
  return phases.length ? phases[phases.length - 1]!.name : '';
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** The scenario as it stands at time t (positions, UAV height/heading/bank, satellite outages). */
export function scenarioAt(s: Scenario, plan: LogisticsPlan, t: number, outages: readonly Outage[]): { scenario: Scenario; uav: TrackState; satOutage: string[] } {
  const m = s.mission!;
  const uav = sampleTrack(plan.track, t, m.turnRateDegS);
  const satOutage = [...new Set(outages.filter((o) => t >= o.t0 && t < o.t1).map((o) => o.nodeId))];
  const nodes = s.nodes.map((n): ScenarioNode => {
    let x: ScenarioNode;
    if (n.id === m.uavId) {
      x = { ...n, position: uav.position, antennaHeightM: uav.altM, headingDeg: uav.headingDeg };
      if (n.sat) x.sat = { ...n.sat, bankDeg: uav.bankDeg };
    } else {
      x = n.velocity && n.velocity.speedMps > 0 ? { ...n, position: nodePositionAt(n, t), headingDeg: n.velocity.courseDeg } : n;
    }
    if (satOutage.includes(n.id)) {
      const { sat: _s, ...rest } = x;
      x = rest;
    }
    return x;
  });
  return { scenario: { ...s, nodes }, uav, satOutage };
}

export function runMission(s: Scenario, lib: Pick<Library, 'modes' | 'numerology'>, o: RunOptions = {}): MissionResult {
  const m = s.mission;
  if (!m) throw new Error('Scenario has no mission');
  const t0 = now();
  const plan = missionPlan(s);
  const stepS = o.stepS ?? m.stepS;
  if (!(stepS > 0)) throw new Error('Time step must be positive');
  const seed = s.seed ?? 1;
  const outages = drawOutages(s, plan.durationS, seed);
  const cache: LinkCache = new Map();
  let lookups = 0;
  const n = Math.floor(plan.durationS / stepS) + 1;
  const times = Array.from({ length: n }, (_, i) => i * stepS);
  if (times[times.length - 1]! < plan.durationS - 1e-9) times.push(plan.durationS);
  const steps: MissionStep[] = [];
  let stopped = false;
  for (let i = 0; i < times.length; i++) {
    if (o.shouldStop?.()) {
      stopped = true;
      break;
    }
    const t = times[i]!;
    const at = scenarioAt(s, plan, t, outages);
    const sc: Scenario = { ...at.scenario, ideal: !!(o.ideal && o.solver) };
    lookups += (sc.nodes.length * (sc.nodes.length - 1)) / 2;
    const a = analyseScenario(sc, lib, o.solver, cache);
    const rtt = c2RoundTrips(a.allocation.flows);
    const c2 = a.allocation.flows.filter((x) => x.flow.isC2);
    const primary = c2.filter((x) => x.redundantOf === undefined);
    let c2RoundTripS = 0;
    for (const x of primary) {
      const copies = c2.filter((y) => (y.redundantOf ?? y.flow.id) === x.flow.id && y.route);
      const best = copies.length ? Math.min(...copies.map((y) => rtt.get(y.flow.id) ?? Infinity)) : Infinity;
      c2RoundTripS = Math.max(c2RoundTripS, best);
    }
    const c2Unroutable = a.flags.some((f) => f.kind === 'unroutable' && primary.some((x) => x.flow.id === f.flowId));
    const video = a.allocation.flows.filter((x) => x.flow.isVideo);
    const step: MissionStep = {
      tS: t,
      phase: phaseAt(plan.phases, t),
      uav: at.uav,
      positions: sc.nodes.map((x) => ({ id: x.id, lat: x.position.lat, lon: x.position.lon, altM: x.antennaHeightM })),
      c2Margin: a.allocation.c2Margin,
      c2RoundTripS,
      c2Met: !c2Unroutable && !a.flags.some((f) => C2_KINDS.has(f.kind)),
      videoMet: video.every((x) => !!x.route) && !a.flags.some((f) => f.kind === 'video-min'),
      c2ViaBackhaul: primary.some((x) => x.viaBackhaul),
      flags: a.flags.map((f) => ({ kind: f.kind, ...(f.flowId !== undefined ? { flowId: f.flowId } : {}), value: f.value, limit: f.limit })),
      flows: a.allocation.flows.map((x) => ({
        id: x.flow.id,
        routed: !!x.route,
        deliveredBps: x.deliveredBps,
        achievableBps: x.achievableBps,
        latencyS: x.latencyS,
        hops: x.hops,
        viaBackhaul: x.viaBackhaul,
        ...(x.redundantOf !== undefined ? { redundantOf: x.redundantOf } : {}),
      })),
      links: a.links.map((l) => ({
        aId: l.aId,
        bId: l.bId,
        distanceM: l.distanceM,
        abMeanSnrDb: l.ab.meanSnrDb,
        baMeanSnrDb: l.ba.meanSnrDb,
        abRate95Bps: l.ab.rate.rate95Bps,
        baRate95Bps: l.ba.rate.rate95Bps,
        abMode95: l.ab.rate.mode95?.id ?? null,
        baMode95: l.ba.rate.mode95?.id ?? null,
      })),
      satOutage: at.satOutage,
      satMasked: a.backhaul.attachments.filter((x) => !x.visible).map((x) => x.nodeId),
      ...(a.ideal ? { idealC2Margin: a.ideal.c2Margin } : {}),
      ...(o.keepAnalyses ? { analysis: a } : {}),
    };
    steps.push(step);
    o.onProgress?.((i + 1) / times.length);
  }
  return { seed, plan, steps, outages, summary: summarise(steps, plan, m, stepS, cache.size, lookups, now() - t0), stopped };
}

/** Each step stands for the interval to the next one (the last for zero time unless it is alone). */
function weights(steps: readonly MissionStep[]): number[] {
  return steps.map((s, i) => (i + 1 < steps.length ? steps[i + 1]!.tS - s.tS : steps.length === 1 ? 1 : 0));
}

function summarise(steps: MissionStep[], plan: LogisticsPlan, m: LogisticsMission, stepS: number, misses: number, lookups: number, elapsedMs: number): MissionSummary {
  const w = weights(steps);
  const frac = (sel: (s: MissionStep) => boolean, idx: number[]) => {
    const tot = idx.reduce((a, i) => a + w[i]!, 0);
    return tot > 0 ? idx.reduce((a, i) => a + (sel(steps[i]!) ? w[i]! : 0), 0) / tot : steps.length ? (idx.every((i) => sel(steps[i]!)) ? 1 : 0) : 0;
  };
  const all = steps.map((_, i) => i);
  let minC2Margin = Infinity;
  let minC2MarginAtS = 0;
  let maxRtt = 0;
  let onBh = 0;
  steps.forEach((s, i) => {
    if (s.c2Margin < minC2Margin) {
      minC2Margin = s.c2Margin;
      minC2MarginAtS = s.tS;
    }
    maxRtt = Math.max(maxRtt, s.c2RoundTripS);
    if (s.c2ViaBackhaul) onBh += w[i]!;
  });
  const phases = plan.phases.map((p) => {
    const idx = all.filter((i) => steps[i]!.tS >= p.t0 && steps[i]!.tS < p.t1 + (p === plan.phases[plan.phases.length - 1] ? 1e-9 : 0));
    return {
      name: p.name,
      t0: p.t0,
      t1: p.t1,
      steps: idx.length,
      fractionC2Met: frac((s) => s.c2Met, idx),
      fractionVideoMet: frac((s) => s.videoMet, idx),
      minC2Margin: idx.reduce((a, i) => Math.min(a, steps[i]!.c2Margin), Infinity),
    };
  });
  return {
    steps: steps.length,
    stepS,
    durationS: plan.durationS,
    fractionC2Met: frac((s) => s.c2Met, all),
    fractionVideoMet: frac((s) => s.videoMet, all),
    minC2Margin,
    minC2MarginAtS,
    maxC2RoundTripS: maxRtt,
    c2OnBackhaulS: onBh,
    phases,
    endurance: enduranceCheck(m, plan),
    linkCache: { hits: lookups - misses, misses },
    elapsedMs,
  };
}

/** Default snapshot moment: the middle of the outbound cruise (the M5 midpoint snapshot), else t = 0. */
export function defaultSnapshotTime(plan: LogisticsPlan): number {
  const c = plan.phases.find((p) => p.name === 'Cruise to receiving ship');
  return c ? (c.t0 + c.t1) / 2 : 0;
}

export interface MomentAnalysis {
  analysis: ScenarioAnalysis;
  /** The scenario as it stands at `timeS` (moved nodes); equals the input when there is no mission. */
  scenario: Scenario;
  timeS: number | null;
  phase: string | null;
  durationS: number | null;
}

/** Static analysis of one moment: with a mission, at `timeS` (default: mid outbound cruise); else as given. */
export function analyseAt(s: Scenario, lib: Pick<Library, 'modes' | 'numerology'>, timeS?: number, solver?: LpSolver): MomentAnalysis {
  if (!s.mission) return { analysis: analyseScenario(s, lib, solver), scenario: s, timeS: null, phase: null, durationS: null };
  const plan = missionPlan(s);
  const t = Math.min(Math.max(timeS ?? defaultSnapshotTime(plan), 0), plan.durationS);
  const at = scenarioAt(s, plan, t, drawOutages(s, plan.durationS, s.seed ?? 1));
  return { analysis: analyseScenario(at.scenario, lib, solver), scenario: at.scenario, timeS: t, phase: phaseAt(plan.phases, t), durationS: plan.durationS };
}
