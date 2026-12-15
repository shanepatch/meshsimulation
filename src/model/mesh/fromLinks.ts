import type { LinkRecord } from '../links/linkRecord';
import { linkId, type DirectedLink, type MeshNetwork } from './types';

/**
 * Mesh network from link records (SPEC §6.2–6.3):
 * - a directed link exists when that direction is usable; its capacity is the 95 % planning rate;
 * - t is heard at r when the mean SNR of t→r ≥ (lowest mode's required SNR − interference margin),
 *   i.e. ≥ 3 − 6 = −3 dB with the defaults (mean power, agreed 16 Dec 2026).
 */
export function meshFromLinks(nodeIds: readonly string[], records: readonly LinkRecord[], lowestModeSnrDb: number, interferenceMarginDb: number): MeshNetwork {
  const links = new Map<string, DirectedLink>();
  const heard = new Set<string>();
  const thr = lowestModeSnrDb - interferenceMarginDb;
  for (const r of records)
    for (const d of [r.ab, r.ba]) {
      if (d.usable) links.set(linkId(d.txId, d.rxId), { id: linkId(d.txId, d.rxId), tx: d.txId, rx: d.rxId, capacityBps: d.rate.rate95Bps });
      if (d.meanSnrDb >= thr) heard.add(linkId(d.txId, d.rxId));
    }
  return { nodes: nodeIds, links, hears: (t, r) => heard.has(linkId(t, r)) };
}
