/**
 * Adaptive modulation and coding, and the COFDM PHY rate (SPEC §5.2). All values assumed until DTC confirms.
 *
 * R = streams · N_data · (bits per symbol × code rate) / T_symbol(B) · (1 − overhead),
 * with T_symbol = T_ref · B_ref / B, so every rate scales exactly with bandwidth.
 *
 * Two-stream modes (both chains carrying different data) are needed to reach DTC's "up to 87 Mbps at
 * 20 MHz": one stream at 4 bits/symbol would need more than one OFDM symbol per hertz. Each stream loses
 * the combining gain, so their thresholds are the single-stream ones + 3 dB, against the same SNR.
 */
export interface PhyMode {
  id: string;
  label: string;
  bitsTimesCodeRate: number;
  streams: 1 | 2;
  requiredSnrDb: number;
}

export interface Numerology {
  dataSubcarriers: number;
  /** Symbol time including guard interval at the reference bandwidth (s). */
  symbolTimeAtReferenceS: number;
  referenceBandwidthHz: number;
  /** Fraction of the raw rate lost to pilots, preambles and framing. */
  overheadFraction: number;
}

export function phyRateBps(mode: PhyMode, bandwidthHz: number, n: Numerology): number {
  const tSym = (n.symbolTimeAtReferenceS * n.referenceBandwidthHz) / bandwidthHz;
  return (mode.streams * n.dataSubcarriers * mode.bitsTimesCodeRate * (1 - n.overheadFraction)) / tSym;
}

/** Overhead that makes `mode` deliver `targetBps` at `bandwidthHz` (used to calibrate against DTC's 87 Mbit/s). */
export function calibrateOverhead(mode: PhyMode, bandwidthHz: number, targetBps: number, n: Omit<Numerology, 'overheadFraction'>): number {
  const raw = phyRateBps(mode, bandwidthHz, { ...n, overheadFraction: 0 });
  return 1 - targetBps / raw;
}

/**
 * The mode the radio uses at this SNR: the highest-rate mode with SNR ≥ required + margin (SPEC §5.2;
 * the 2 dB hysteresis is applied as a margin in a single snapshot). null = no usable mode.
 */
export function selectMode(snrDb: number, modes: readonly PhyMode[], marginDb: number, bandwidthHz: number, n: Numerology): PhyMode | null {
  let best: PhyMode | null = null;
  let bestRate = -1;
  for (const m of modes) {
    if (snrDb < m.requiredSnrDb + marginDb) continue;
    const r = phyRateBps(m, bandwidthHz, n);
    if (r > bestRate) {
      best = m;
      bestRate = r;
    }
  }
  return best;
}
