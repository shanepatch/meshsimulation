/**
 * Abstract mesh network for the airtime model (SPEC §6). Built from link records by `meshFromLinks`,
 * or directly in tests. All rates in bit/s, times in s.
 */
export interface DirectedLink {
  /** `${tx}>${rx}` */
  id: string;
  tx: string;
  rx: string;
  /** Capacity c of this direction (bit/s): the 95 % planning rate (agreed 16 Dec 2026). */
  capacityBps: number;
  /** Absent for mesh radio links. */
  kind?: 'backhaul';
}

/**
 * Satellite / internet path between two nodes (SPEC §6.9): terminal → satellite → gateway → internet →
 * (the other node's satellite or terrestrial access). Uses no mesh airtime. Built by `sat.backhaulNetwork`.
 * `capacityBps` = the smallest resource on the chain; the resources themselves are shared by every edge
 * that uses them (e.g. one Velaris terminal carrying traffic to two ships).
 */
export interface BackhaulEdge extends DirectedLink {
  kind: 'backhaul';
  /** One-way delay excluding serialisation and queueing (s). */
  latencyS: number;
  /** Product of the two ends' service availabilities. */
  availability: number;
  /** Resource ids (each `${node}:up` or `${node}:down`) this direction consumes. */
  resources: string[];
  /** Human-readable chain, e.g. ["Velaris (UAV)", "internet", "Starlink welfare (ship B)"]. */
  chain: string[];
}

export interface Backhaul {
  edges: ReadonlyMap<string, BackhaulEdge>;
  /** Resource id → capacity (bit/s). Unlimited resources are omitted. */
  resources: ReadonlyMap<string, number>;
}

export interface MeshNetwork {
  nodes: readonly string[];
  /** Usable directed links. Routing uses a pair only when both directions are usable (§6.2). */
  links: ReadonlyMap<string, DirectedLink>;
  /** True if transmitter t is heard at receiver r (interference range, §6.3). */
  hears(t: string, r: string): boolean;
  /** Satellite / internet edges (§6.9), outside the airtime model. */
  backhaul?: Backhaul;
}

export interface MacParams {
  eta0: number;
  deltaPerNode: number;
  etaFloor: number;
  schedulingFactor: number;
  slotDelayS: number;
}

export interface Flow {
  id: string;
  src: string;
  dst: string;
  demandBps: number;
  /** Lower number = served first (strict priority). Defaults: C2 1, relay status 2, video 3; editable per class. */
  priority: number;
  /** C2 flow: its class margin is checked against the C2 requirement (§6.5). */
  isC2?: boolean;
  /** Payload video: checked against the minimum usable video rate (§6.9). */
  isVideo?: boolean;
  packetBytes: number;
}

export const linkId = (tx: string, rx: string) => `${tx}>${rx}`;
export const backhaulId = (tx: string, rx: string) => `${tx}~>${rx}`;
