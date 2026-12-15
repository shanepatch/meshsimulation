/**
 * Sea state as one setting (SPEC §4.2, §4.3, §4.4). All SI.
 *
 * ASSUMED (agreed with Shane, 15 Dec 2026; to be replaced by observed values on test days):
 * - Hs per Douglas sea state = midpoint of the Douglas / WMO wave-height band.
 * - Peak period Tp from the fully developed Pierson–Moskowitz spectrum:
 *     Hs = 0.21·U²/g and ωp = 0.877·g/U  ⇒  Tp = (2π/0.877)·√(Hs/(0.21·g)) ≈ 4.99·√Hs.
 *   This is local wind sea; offshore NSW swell is often longer (8–12 s), so Tp is editable.
 */

/** Standard gravity (m/s²). */
export const G = 9.80665;

/** Tp (s) of a fully developed Pierson–Moskowitz sea with significant wave height hsM (assumed). */
export function pmPeakPeriodS(hsM: number): number {
  if (hsM <= 0) return 0;
  return ((2 * Math.PI) / 0.877) * Math.sqrt(hsM / (0.21 * G));
}

export type DouglasSeaState = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface SeaStateRow {
  state: DouglasSeaState;
  name: string;
  /** Douglas / WMO wave-height band (m). */
  hsMinM: number;
  hsMaxM: number;
  /** Representative Hs (m): band midpoint (assumed). */
  hsM: number;
}

const band = (state: DouglasSeaState, name: string, lo: number, hi: number): SeaStateRow => ({
  state,
  name,
  hsMinM: lo,
  hsMaxM: hi,
  hsM: (lo + hi) / 2,
});

export const SEA_STATE_TABLE: readonly SeaStateRow[] = [
  band(0, 'Calm (glassy)', 0, 0),
  band(1, 'Calm (rippled)', 0, 0.1),
  band(2, 'Smooth', 0.1, 0.5),
  band(3, 'Slight', 0.5, 1.25),
  band(4, 'Moderate', 1.25, 2.5),
  band(5, 'Rough', 2.5, 4),
  band(6, 'Very rough', 4, 6),
];

/** What the user sets: a sea state, or Hs directly, plus optional overrides. */
export interface SeaInput {
  seaState?: DouglasSeaState;
  /** Significant wave height (m); overrides the sea-state table. */
  hsM?: number;
  /** Peak period (s); default from Hs via pmPeakPeriodS. */
  tpS?: number;
  /** RMS surface height for Ament roughness (m); default Hs/4 (§4.2). */
  sigmaHM?: number;
  /** USV antenna heave standard deviation (m); default 0.25·Hs (§4.3). */
  heaveSigmaM?: number;
}

/** Derived sea parameters, consistent across roughness, heave and wave blockage. */
export interface SeaParams {
  hsM: number;
  tpS: number;
  /** Ament roughness σh (m). */
  sigmaHM: number;
  /** USV heave σz (m). */
  heaveSigmaM: number;
  /** Typical crest height above mean level, Hs/2 (m) (§4.4). */
  crestHeightM: number;
  /** Distance of the blocking crest from the USV: dominant deep-water wavelength 1.56·Tp² (m) (§4.4). */
  crestDistanceM: number;
}

/** Deep-water wavelength (m) for wave period tS: g·T²/(2π) ≈ 1.56·T². */
export function deepWaterWavelengthM(tS: number): number {
  return (G * tS * tS) / (2 * Math.PI);
}

export function resolveSea(input: SeaInput): SeaParams {
  let hsM = input.hsM;
  if (hsM === undefined) {
    const row = SEA_STATE_TABLE.find((r) => r.state === (input.seaState ?? 0));
    if (!row) throw new Error(`Unknown sea state ${input.seaState}`);
    hsM = row.hsM;
  }
  if (!(hsM >= 0)) throw new Error(`Hs must be ≥ 0 (got ${hsM})`);
  const tpS = input.tpS ?? pmPeakPeriodS(hsM);
  return {
    hsM,
    tpS,
    sigmaHM: input.sigmaHM ?? hsM / 4,
    heaveSigmaM: input.heaveSigmaM ?? 0.25 * hsM,
    crestHeightM: hsM / 2,
    crestDistanceM: deepWaterWavelengthM(tpS),
  };
}
