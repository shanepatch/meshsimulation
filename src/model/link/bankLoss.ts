/**
 * Optional bank-angle loss (SPEC §4.5): a constant penalty while a UAV is turning, so the user can test
 * sensitivity. Default 0 dB; typical 5–10 dB. Applied per time step once tracks exist (milestone 6).
 */
export const DEFAULT_BANK_LOSS_DB = 0;

export function bankLossDb(turning: boolean, penaltyDb = DEFAULT_BANK_LOSS_DB): number {
  if (!(penaltyDb >= 0)) throw new Error(`Bank-angle penalty must be ≥ 0 dB (got ${penaltyDb})`);
  return turning ? penaltyDb : 0;
}
