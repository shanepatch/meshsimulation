import { c2RoundTrips, type Allocation } from './allocate';

/**
 * Requirement checks (SPEC §6.5, §6.9), agreed with Shane on 16 Dec 2026:
 * - C2 margin ≥ factor (default 2);
 * - C2 round trip ≤ limit (default 2.0 s, replacing the earlier 0.5 s one-way limit; GEO at both ends ≈ 1.7 s);
 * - C2 failsafe timeout (default 20 s) must exceed the round trip plus a margin;
 * - payload video ≥ the minimum usable rate (default 64 kbit/s), flagged with whether it runs over backhaul.
 */
export interface Requirements {
  c2MarginFactor: number;
  c2RoundTripLimitS: number;
  failsafeTimeoutS: number;
  failsafeMarginS: number;
  videoMinBps: number;
}

export type FlagKind = 'unroutable' | 'c2-margin' | 'c2-round-trip' | 'failsafe' | 'video-min';

export interface Flag {
  kind: FlagKind;
  flowId?: string;
  value: number;
  limit: number;
  message: string;
}

export function requirementFlags(a: Allocation, req: Requirements): Flag[] {
  const out: Flag[] = [];
  const rtt = c2RoundTrips(a.flows);
  for (const x of a.flows) {
    const f = x.flow;
    if (!x.route) {
      out.push({ kind: 'unroutable', flowId: f.id, value: 0, limit: f.demandBps, message: `${f.id}: no route` });
      continue;
    }
    if (f.isC2) {
      // Redundant C2: the flow is fine if either copy meets the limit.
      const copies = a.flows.filter((y) => (y.redundantOf ?? y.flow.id) === (x.redundantOf ?? f.id) && y.route);
      const best = Math.min(...copies.map((y) => rtt.get(y.flow.id) ?? Infinity));
      if (x.redundantOf === undefined && best > req.c2RoundTripLimitS)
        out.push({ kind: 'c2-round-trip', flowId: f.id, value: best, limit: req.c2RoundTripLimitS, message: `${f.id}: C2 round trip ${best.toFixed(2)} s exceeds ${req.c2RoundTripLimitS} s` });
      const r = rtt.get(f.id) ?? Infinity;
      if (req.failsafeTimeoutS < r + req.failsafeMarginS)
        out.push({ kind: 'failsafe', flowId: f.id, value: r, limit: req.failsafeTimeoutS, message: `${f.id}: failsafe timeout ${req.failsafeTimeoutS} s is shorter than the round trip ${r.toFixed(2)} s + ${req.failsafeMarginS} s margin` });
    }
    if (f.isVideo && x.deliveredBps < req.videoMinBps)
      out.push({
        kind: 'video-min',
        flowId: f.id,
        value: x.deliveredBps,
        limit: req.videoMinBps,
        message: `${f.id}: video ${(x.deliveredBps / 1e3).toFixed(0)} kbit/s${x.viaBackhaul ? ' over satellite' : ''} is below the usable minimum ${(req.videoMinBps / 1e3).toFixed(0)} kbit/s`,
      });
  }
  if (Number.isFinite(a.c2Margin) && a.c2Margin < req.c2MarginFactor)
    out.push({ kind: 'c2-margin', value: a.c2Margin, limit: req.c2MarginFactor, message: `C2 margin ${a.c2Margin.toFixed(2)}× is below ${req.c2MarginFactor}×` });
  return out;
}
