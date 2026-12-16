import { backhaulId, type Backhaul, type BackhaulEdge } from '../mesh/types';
import { bodyElevationDeg, C_MPS, geoLook, inSector, type GeoPosition, type MaskSector } from './geometry';

/**
 * Satellite and internet backhaul (SPEC §6.9). Every node with an internet attachment (a satellite terminal
 * or a terrestrial connection) can reach every other attached node through the internet:
 *   A's access (up) → internet → B's access (down).
 * One-way delay = pass(A) + internet + pass(B), where for a GEO service
 *   pass = (slant terminal→satellite + slant satellite→gateway) / c + processing,
 * and for LEO and terrestrial services a fixed, editable pass delay (incl. processing).
 * Capacity: A's up rate and B's down rate are separate shared resources; an edge's capacity is the smaller.
 */
export type SatOrbit = 'GEO' | 'LEO' | 'terrestrial';

export interface SatService {
  id: string;
  label: string;
  orbit: SatOrbit;
  /** GEO only. */
  satLonDeg?: number;
  /** GEO only: the gateway (satellite access station). */
  gateway?: GeoPosition;
  /** GEO: processing per pass. LEO / terrestrial: 0 (included in `passDelayS`). */
  processingS: number;
  /** LEO / terrestrial: one-way terminal ↔ internet delay incl. processing. */
  passDelayS?: number;
  /** Terminal → network rate available to this operation (bit/s); Infinity = not limiting. */
  upBps: number;
  /** Network → terminal rate (bit/s). */
  downBps: number;
  /** Fraction of time the service is available. */
  availability: number;
  /** GEO: below this elevation the terminal is treated as having no service. */
  minElevationDeg: number;
  /** LEO handover outages for time stepping (M6): mean rate (per hour) and mean duration (s). */
  outagesPerHour?: number;
  outageMeanS?: number;
}

export interface Attachment {
  nodeId: string;
  serviceId: string;
  position: GeoPosition;
  /** Platform heading (deg true): for bank masking and relative mask sectors. */
  headingDeg?: number;
  /** Airframe bank (deg, + = right wing down): satellite masked if below `bodyMaskDeg` in the airframe frame. */
  bankDeg?: number;
  bodyMaskDeg?: number;
  /** Superstructure or airframe masking sectors relative to the heading. */
  masks?: MaskSector[];
}

export interface AttachmentStatus {
  nodeId: string;
  serviceId: string;
  visible: boolean;
  /** Why the satellite is not usable (empty when visible). */
  reasons: string[];
  elevationDeg?: number;
  azimuthDeg?: number;
  /** One pass terminal → network (s). */
  passDelayS: number;
  slantM?: number;
  gatewaySlantM?: number;
}

/** Assess one attachment: geometry, masking and pass delay. */
export function attachmentStatus(a: Attachment, s: SatService): AttachmentStatus {
  const base = { nodeId: a.nodeId, serviceId: a.serviceId };
  if (s.orbit !== 'GEO') return { ...base, visible: true, reasons: [], passDelayS: s.passDelayS ?? 0 };
  if (s.satLonDeg === undefined || !s.gateway) throw new Error(`GEO service ${s.id} needs satLonDeg and gateway`);
  const look = geoLook(a.position, s.satLonDeg);
  const gw = geoLook(s.gateway, s.satLonDeg);
  const reasons: string[] = [];
  if (look.elevationDeg < s.minElevationDeg) reasons.push(`elevation ${look.elevationDeg.toFixed(1)}° below ${s.minElevationDeg}°`);
  if (gw.elevationDeg < 0) reasons.push(`gateway cannot see the satellite`);
  if (a.bankDeg !== undefined) {
    const be = bodyElevationDeg(look.enu, a.headingDeg ?? 0, a.bankDeg);
    if (be < (a.bodyMaskDeg ?? 0)) reasons.push(`airframe shadowing at ${a.bankDeg}° bank (satellite ${be.toFixed(1)}° above the antenna plane)`);
  }
  for (const m of a.masks ?? []) {
    const rel = look.azimuthDeg - (a.headingDeg ?? 0);
    if (inSector(rel, m) && look.elevationDeg < m.maxElevationDeg) reasons.push(`masked by ${m.label ?? 'sector'}`);
  }
  return {
    ...base,
    visible: reasons.length === 0,
    reasons,
    elevationDeg: look.elevationDeg,
    azimuthDeg: look.azimuthDeg,
    slantM: look.slantM,
    gatewaySlantM: gw.slantM,
    passDelayS: (look.slantM + gw.slantM) / C_MPS + s.processingS,
  };
}

export interface BackhaulResult {
  backhaul: Backhaul;
  attachments: AttachmentStatus[];
}

/** Backhaul edges between every pair of attached nodes whose services are usable now. */
export function backhaulNetwork(attachments: readonly Attachment[], services: readonly SatService[], internetDelayS: number): BackhaulResult {
  const svc = new Map(services.map((s) => [s.id, s]));
  const get = (id: string) => {
    const s = svc.get(id);
    if (!s) throw new Error(`Unknown satellite service ${id}`);
    return s;
  };
  const status = attachments.map((a) => attachmentStatus(a, get(a.serviceId)));
  const resources = new Map<string, number>();
  for (const a of attachments) {
    const s = get(a.serviceId);
    if (Number.isFinite(s.upBps)) resources.set(`${a.nodeId}:up`, s.upBps);
    if (Number.isFinite(s.downBps)) resources.set(`${a.nodeId}:down`, s.downBps);
  }
  const edges = new Map<string, BackhaulEdge>();
  attachments.forEach((a, i) =>
    attachments.forEach((b, j) => {
      if (i === j || a.nodeId === b.nodeId || !status[i]!.visible || !status[j]!.visible) return;
      const sa = get(a.serviceId);
      const sb = get(b.serviceId);
      const id = backhaulId(a.nodeId, b.nodeId);
      edges.set(id, {
        id,
        tx: a.nodeId,
        rx: b.nodeId,
        kind: 'backhaul',
        capacityBps: Math.min(sa.upBps, sb.downBps),
        latencyS: status[i]!.passDelayS + internetDelayS + status[j]!.passDelayS,
        availability: sa.availability * sb.availability,
        resources: [`${a.nodeId}:up`, `${b.nodeId}:down`].filter((r) => resources.has(r)),
        chain: [`${sa.label} (${a.nodeId})`, 'internet', `${sb.label} (${b.nodeId})`],
      });
    }),
  );
  return { backhaul: { edges, resources }, attachments: status };
}

/** Add backhaul to a mesh network (returns a new network object). */
export function withBackhaul<T extends { backhaul?: Backhaul }>(net: T, b: Backhaul): T {
  return { ...net, backhaul: b };
}
