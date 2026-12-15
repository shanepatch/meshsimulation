/** Free-space path loss (dB). Distance clamped to ≥ 1 m. */
export function fsplDb(dM: number, fHz: number): number {
  return 20 * Math.log10(Math.max(dM, 1)) + 20 * Math.log10(fHz) - 147.55;
}
