import { linkRecord, type LinkRecord } from '../links/linkRecord';
import type { LinkSettings, MeshNode } from '../links/types';
import { allocate, type Allocation } from '../mesh/allocate';
import { meshFromLinks } from '../mesh/fromLinks';
import { idealAllocate, type IdealResult, type LpSolver } from '../mesh/ideal';
import { requirementFlags, type Flag } from '../mesh/requirements';
import type { BackhaulEdge, DirectedLink, Flow, MeshNetwork } from '../mesh/types';
import { backhaulNetwork, type Attachment, type AttachmentStatus } from '../sat/backhaul';
import { resolveSea, type SeaParams } from '../sea/seaState';
import type { Library } from './library';
import type { Scenario, ScenarioNode } from './types';

/**
 * One static analysis of a scenario (SPEC §5–6, M5): link records for every pair → mesh network →
 * satellite/internet backhaul → allocation (+ ideal LP when asked) → requirement flags.
 * The result is plain data (structured-clone safe) so the worker can post it to the UI.
 */
export interface ScenarioAnalysis {
  sea: SeaParams;
  /** Per node: the model node actually used (heights, σ after the sea state). */
  nodes: MeshNode[];
  links: LinkRecord[];
  /** Directed mesh links usable for routing (both directions usable). */
  meshLinks: DirectedLink[];
  /** [tx, rx] pairs where tx is heard at rx (interference range, §6.3). */
  hears: [string, string][];
  backhaul: { edges: BackhaulEdge[]; resources: [string, number][]; attachments: AttachmentStatus[] };
  flows: Flow[];
  allocation: Allocation;
  ideal: IdealResult | null;
  flags: Flag[];
  timingsMs: { links: number; allocation: number; ideal: number };
}

export function toMeshNode(n: ScenarioNode, sea: SeaParams): MeshNode {
  return {
    id: n.id,
    name: n.name,
    kind: n.kind,
    position: n.position,
    antennaHeightM: n.antennaHeightM,
    heightSigmaM: n.heaveFromSea ? sea.heaveSigmaM : n.heightSigmaM,
    ...(n.minHeightM !== undefined ? { minHeightM: n.minHeightM } : {}),
    waveBlockage: n.waveBlockage,
    diversitySpacingM: n.diversitySpacingM,
    radio: n.radio,
    antenna: n.antenna,
    extraLossDb: n.extraLossDb,
    interferenceRiseDb: n.interferenceRiseDb,
    bankLossDb: n.bankLossDb,
  };
}

export function scenarioFlows(s: Scenario): Flow[] {
  const ids = new Set(s.nodes.map((n) => n.id));
  return s.flows
    .filter((f) => ids.has(f.src) && ids.has(f.dst))
    .map((f) => {
      const c = s.classes.find((x) => x.id === f.classId);
      if (!c) throw new Error(`Flow ${f.id}: unknown class ${f.classId}`);
      return {
        id: f.id,
        src: f.src,
        dst: f.dst,
        demandBps: f.rateBps ?? c.rateBps,
        priority: c.priority,
        isC2: c.isC2,
        isVideo: c.isVideo,
        packetBytes: c.packetBytes,
      };
    });
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Link cache for time stepping (SPEC §7: "cache links whose end positions have not changed"). Keyed by both
 * end nodes' full model parameters (and any node a directional antenna tracks); valid for one scenario's
 * link settings, so make a new cache per run.
 */
export type LinkCache = Map<string, LinkRecord>;

function linkKey(a: MeshNode, b: MeshNode, byId: ReadonlyMap<string, MeshNode>): string {
  const tracked = (n: MeshNode) => {
    const bs = n.antenna.boresight;
    return bs && 'trackNodeId' in bs ? byId.get(bs.trackNodeId)?.position ?? null : null;
  };
  return JSON.stringify([a, b, tracked(a), tracked(b)]);
}

export function linkRecordsCached(nodes: readonly MeshNode[], settings: LinkSettings, cache?: LinkCache): LinkRecord[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out: LinkRecord[] = [];
  for (let i = 0; i < nodes.length; i++)
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]!;
      const b = nodes[j]!;
      if (!cache) {
        out.push(linkRecord(a, b, settings, byId));
        continue;
      }
      const k = linkKey(a, b, byId);
      let r = cache.get(k);
      if (!r) {
        r = linkRecord(a, b, settings, byId);
        cache.set(k, r);
      }
      out.push(r);
    }
  return out;
}

export function analyseScenario(s: Scenario, lib: Pick<Library, 'modes' | 'numerology'>, solver?: LpSolver, linkCache?: LinkCache): ScenarioAnalysis {
  const sea = resolveSea({ seaState: s.env.seaState });
  const nodes = s.nodes.map((n) => toMeshNode(n, sea));
  const settings: LinkSettings = {
    freqHz: s.env.freqHz,
    bandwidthHz: s.env.bandwidthHz,
    kFactor: s.env.kFactor,
    pol: s.env.pol,
    sea,
    mimoGainDb: s.phy.mimoGainDb,
    marginDb: s.phy.marginDb,
    modes: lib.modes,
    numerology: lib.numerology,
  };
  const t0 = now();
  const links = linkRecordsCached(nodes, settings, linkCache);
  const t1 = now();
  const lowest = Math.min(...lib.modes.map((m) => m.requiredSnrDb));
  const base = meshFromLinks(
    nodes.map((n) => n.id),
    links,
    lowest,
    s.mac.interferenceMarginDb,
  );
  const attachments: Attachment[] = s.nodes
    .filter((n) => n.sat)
    .map((n) => ({
      nodeId: n.id,
      serviceId: n.sat!.serviceId,
      position: { latDeg: n.position.lat, lonDeg: n.position.lon, altM: n.antennaHeightM },
      headingDeg: n.headingDeg,
      ...(n.sat!.bankDeg !== undefined ? { bankDeg: n.sat!.bankDeg } : {}),
      ...(n.sat!.bodyMaskDeg !== undefined ? { bodyMaskDeg: n.sat!.bodyMaskDeg } : {}),
      ...(n.sat!.masks ? { masks: n.sat!.masks } : {}),
    }));
  const bh = backhaulNetwork(attachments, s.satellite.services, s.satellite.internetDelayS);
  const net: MeshNetwork = { ...base, backhaul: bh.backhaul };
  const flows = scenarioFlows(s);
  const allocation = allocate(net, flows, s.mac, {
    satPolicy: s.satellite.policy,
    c2MarginFactor: s.requirements.c2MarginFactor,
    c2RoundTripLimitS: s.requirements.c2RoundTripLimitS,
  });
  const t2 = now();
  const ideal = s.ideal && solver ? idealAllocate(net, flows, s.mac, solver) : null;
  const t3 = now();
  const hears: [string, string][] = [];
  for (const a of nodes) for (const b of nodes) if (a.id !== b.id && base.hears(a.id, b.id)) hears.push([a.id, b.id]);
  return {
    sea,
    nodes,
    links,
    meshLinks: [...base.links.values()].filter((l) => base.links.has(`${l.rx}>${l.tx}`)),
    hears,
    backhaul: { edges: [...bh.backhaul.edges.values()], resources: [...bh.backhaul.resources], attachments: bh.attachments },
    flows,
    allocation,
    ideal,
    flags: requirementFlags(allocation, s.requirements),
    timingsMs: { links: t1 - t0, allocation: t2 - t1, ideal: t3 - t2 },
  };
}
