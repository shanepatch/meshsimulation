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
}

export interface MeshNetwork {
  nodes: readonly string[];
  /** Usable directed links. Routing uses a pair only when both directions are usable (§6.2). */
  links: ReadonlyMap<string, DirectedLink>;
  /** True if transmitter t is heard at receiver r (interference range, §6.3). */
  hears(t: string, r: string): boolean;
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
  packetBytes: number;
}

export const linkId = (tx: string, rx: string) => `${tx}>${rx}`;
