import type { AirVehicle, GroundNode, LinkEnv, ObstacleDef, Scenario } from './types';

/** Envelope written to scenario files, local storage and share links. */
export interface ScenarioFile {
  app: 'uasrange';
  version: 1;
  savedAt?: string;
  scenario: Scenario;
}

export function toScenarioFile(s: Scenario, savedAt = new Date().toISOString()): ScenarioFile {
  return { app: 'uasrange', version: 1, savedAt, scenario: s };
}

export function serializeScenario(s: Scenario): string {
  return JSON.stringify(toScenarioFile(s), null, 2);
}

export class ScenarioError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback: number, path: string, issues: string[]): number => {
  if (v === undefined) return fallback;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  issues.push(`${path}: expected a number`);
  return fallback;
};
const str = (v: unknown, fallback: string): string => (typeof v === 'string' ? v : fallback);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);

/**
 * Parse a scenario from JSON (a ScenarioFile or a bare Scenario). Unknown fields are dropped and
 * missing ones are filled from `defaults`, so files from older versions still load.
 * Throws ScenarioError if the content isn't a usable scenario.
 */
export function parseScenario(json: string | unknown, defaults: Scenario): { scenario: Scenario; issues: string[] } {
  let raw: unknown = json;
  if (typeof json === 'string') {
    try {
      raw = JSON.parse(json);
    } catch {
      throw new ScenarioError('Not a JSON file.');
    }
  }
  if (isObj(raw) && 'scenario' in raw) {
    if (raw.app !== undefined && raw.app !== 'uasrange') throw new ScenarioError('This file is not a UAS Range Planner scenario.');
    raw = raw.scenario;
  }
  if (!isObj(raw)) throw new ScenarioError('No scenario found in the file.');
  const issues: string[] = [];
  const d = defaults;

  // Nodes
  if (!Array.isArray(raw.nodes) || raw.nodes.length === 0) throw new ScenarioError('The scenario has no ground nodes.');
  const nodes: GroundNode[] = raw.nodes.slice(0, 4).map((n, i): GroundNode => {
    if (!isObj(n) || !isObj(n.position)) throw new ScenarioError(`Ground node ${i + 1} has no position.`);
    const base = d.nodes[i] ?? d.nodes[0]!;
    const p = `nodes[${i}]`;
    const antennaType = oneOf(n.antennaType, ['omni', 'directional'] as const, base.antennaType);
    const node: GroundNode = {
      id: str(n.id, `node${i + 1}`),
      name: str(n.name, `Node ${i + 1}`),
      position: { lat: num(n.position.lat, NaN, `${p}.position.lat`, issues), lon: num(n.position.lon, NaN, `${p}.position.lon`, issues) },
      txDbmPerChain: num(n.txDbmPerChain, base.txDbmPerChain, `${p}.txDbmPerChain`, issues),
      antennaAmslM: num(n.antennaAmslM, base.antennaAmslM, `${p}.antennaAmslM`, issues),
      antennaType,
      gainDbi: num(n.gainDbi, antennaType === 'omni' ? 6 : 17, `${p}.gainDbi`, issues),
      feederLossDb: num(n.feederLossDb, base.feederLossDb, `${p}.feederLossDb`, issues),
      diversitySpacingM: num(n.diversitySpacingM, 0, `${p}.diversitySpacingM`, issues),
      role: oneOf(n.role, ['c2', 'monitoring'] as const, 'monitoring'),
      presetId: typeof n.presetId === 'string' ? n.presetId : undefined,
    };
    if (antennaType === 'directional') {
      node.boresightDeg = num(n.boresightDeg, 0, `${p}.boresightDeg`, issues);
      node.beamwidthDeg = num(n.beamwidthDeg, 30, `${p}.beamwidthDeg`, issues);
    }
    if (!Number.isFinite(node.position.lat) || !Number.isFinite(node.position.lon)) {
      throw new ScenarioError(`Ground node ${i + 1} (${node.name}) has an invalid position.`);
    }
    return node;
  });
  // Unique ids, exactly one C2
  const seen = new Set<string>();
  nodes.forEach((n, i) => {
    while (seen.has(n.id)) n.id = `${n.id}-${i + 1}`;
    seen.add(n.id);
  });
  const c2s = nodes.filter((n) => n.role === 'c2');
  if (c2s.length !== 1) {
    nodes.forEach((n) => (n.role = 'monitoring'));
    (c2s[0] ?? nodes[0]!).role = 'c2';
    issues.push('Exactly one node must be C2; roles were adjusted.');
  }

  // Air vehicle
  const a = isObj(raw.air) ? raw.air : {};
  const air: AirVehicle = {
    name: str(a.name, d.air.name),
    txDbmPerChain: num(a.txDbmPerChain, d.air.txDbmPerChain, 'air.txDbmPerChain', issues),
    gainDbi: num(a.gainDbi, d.air.gainDbi, 'air.gainDbi', issues),
    airframeLossDb: num(a.airframeLossDb, d.air.airframeLossDb, 'air.airframeLossDb', issues),
    feederLossDb: num(a.feederLossDb, d.air.feederLossDb, 'air.feederLossDb', issues),
    altitudeAmslM: num(a.altitudeAmslM, d.air.altitudeAmslM, 'air.altitudeAmslM', issues),
    groundSpeedMps: num(a.groundSpeedMps, d.air.groundSpeedMps, 'air.groundSpeedMps', issues),
    presetId: typeof a.presetId === 'string' ? a.presetId : d.air.presetId,
  };
  if (air.groundSpeedMps <= 0) air.groundSpeedMps = d.air.groundSpeedMps;

  // Leg
  const l = isObj(raw.leg) ? raw.leg : {};
  const cs = isObj(l.customStart) ? l.customStart : {};
  const leg: Scenario['leg'] = {
    startMode: oneOf(l.startMode, ['c2', 'custom'] as const, d.leg.startMode),
    customStart: {
      lat: num(cs.lat, d.leg.customStart.lat, 'leg.customStart.lat', issues),
      lon: num(cs.lon, d.leg.customStart.lon, 'leg.customStart.lon', issues),
    },
    bearingDeg: num(l.bearingDeg, d.leg.bearingDeg, 'leg.bearingDeg', issues),
    lengthM: Math.max(100, num(l.lengthM, d.leg.lengthM, 'leg.lengthM', issues)),
  };

  // Environment
  const e = isObj(raw.env) ? raw.env : {};
  const env: LinkEnv & { thresholdPresetId?: string } = {
    freqHz: num(e.freqHz, d.env.freqHz, 'env.freqHz', issues),
    thresholdDbm: num(e.thresholdDbm, d.env.thresholdDbm, 'env.thresholdDbm', issues),
    mimoGainDb: num(e.mimoGainDb, d.env.mimoGainDb, 'env.mimoGainDb', issues),
    kFactor: num(e.kFactor, d.env.kFactor, 'env.kFactor', issues),
    sigmaHM: num(e.sigmaHM, d.env.sigmaHM, 'env.sigmaHM', issues),
    usableFraction: num(e.usableFraction, d.env.usableFraction, 'env.usableFraction', issues),
    usableWindowM: num(e.usableWindowM, d.env.usableWindowM, 'env.usableWindowM', issues),
    thresholdPresetId: typeof e.thresholdPresetId === 'string' ? e.thresholdPresetId : d.env.thresholdPresetId,
  };

  // Obstacles: keep the file's list if present, else the defaults
  const obstacles: ObstacleDef[] = Array.isArray(raw.obstacles)
    ? raw.obstacles.filter(isObj).map((o, i): ObstacleDef => {
        const base = d.obstacles.find((x) => x.id === o.id);
        const coord = (v: unknown, fb: number | null) => (v === null ? null : typeof v === 'number' && Number.isFinite(v) ? v : fb);
        return {
          id: str(o.id, `obstacle${i + 1}`),
          name: str(o.name, base?.name ?? `Obstacle ${i + 1}`),
          lat: coord(o.lat, base?.lat ?? null),
          lon: coord(o.lon, base?.lon ?? null),
          heightM: num(o.heightM, base?.heightM ?? 0, `obstacles[${i}].heightM`, issues),
          allowanceM: num(o.allowanceM, base?.allowanceM ?? 0, `obstacles[${i}].allowanceM`, issues),
          radiusM: num(o.radiusM, base?.radiusM ?? 100, `obstacles[${i}].radiusM`, issues),
          enabled: typeof o.enabled === 'boolean' ? o.enabled : true,
          notes: typeof o.notes === 'string' ? o.notes : base?.notes,
        };
      })
    : structuredClone(d.obstacles);

  return { scenario: { version: 1, nodes, air, leg, env, obstacles }, issues };
}

// ---------- share links ----------

const toB64Url = (bytes: Uint8Array) => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64Url = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/** Compact, URL-safe encoding of a scenario for the "#s=" share link (deflate + base64url). */
export async function encodeScenarioHash(s: Scenario): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(s));
  return toB64Url(await pipe(json, new CompressionStream('deflate-raw')));
}

export async function decodeScenarioHash(hash: string): Promise<unknown> {
  const bytes = await pipe(fromB64Url(hash), new DecompressionStream('deflate-raw'));
  return JSON.parse(new TextDecoder().decode(bytes));
}
