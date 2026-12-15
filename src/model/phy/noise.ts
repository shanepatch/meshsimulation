/**
 * Noise and SNR (SPEC §5.1). N = −174 + 10·log10(B_occ) + NF (+ site interference-and-noise rise) dBm.
 * B_occ is taken as the channel bandwidth, as in the spec's NF derivation.
 */
export const KT0_DBM_PER_HZ = -174;

export function noiseFloorDbm(bandwidthHz: number, noiseFigureDb: number, interferenceRiseDb = 0): number {
  return KT0_DBM_PER_HZ + 10 * Math.log10(bandwidthHz) + noiseFigureDb + interferenceRiseDb;
}

/**
 * Noise figure implied by a datasheet sensitivity: sens = −174 + 10·log10(B) + NF + SNRreq.
 * BluSDR: −98 dBm at 2.5 MHz, QPSK 1/2 needing 5 dB (assumed) ⇒ NF = 7.02 dB (derived, to confirm with DTC).
 */
export function deriveNoiseFigureDb(sensitivityDbm: number, bandwidthHz: number, requiredSnrDb: number): number {
  return sensitivityDbm - KT0_DBM_PER_HZ - 10 * Math.log10(bandwidthHz) - requiredSnrDb;
}
