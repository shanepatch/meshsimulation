import type { AirVehicle, GroundNode, Leg, LinkEnv } from '../types';
import { ftToM } from '../units';

/**
 * NMP1983 Feb-2027 trial defaults (spec §4). Positions/values to be confirmed.
 * Lines marked @public-name / @public-round are rewritten by the PUBLIC_BUILD=true build
 * (vite.config.ts): names replaced, positions rounded to 0.01°. scripts/verify-public.mjs checks
 * that none of the exact values reach dist/. Keep the markers on the same line as the value.
 */
/**
 * Beecroft position used by the spec §9 validation table (spec §4.1 value). The reference results
 * were computed from it, so the validation tests use it; the app default below is the surveyed OP.
 */
export const SPEC9_BEECROFT_POSITION = { lat: -35.094, lon: 150.8054 };

export const beecroft: GroundNode = {
  id: 'beecroft', // @public-name node1
  name: 'Beecroft OP', // @public-name Node 1
  position: { lat: -35.071368, lon: 150.830697 }, // @public-round
  txDbmPerChain: 30,
  antennaAmslM: 101,
  antennaType: 'omni',
  gainDbi: 6,
  feederLossDb: 1.5,
  diversitySpacingM: 0,
  role: 'c2',
};

export const bellambi: GroundNode = {
  id: 'bellambi', // @public-name node2
  name: 'Bellambi', // @public-name Node 2
  position: { lat: -34.3695, lon: 150.9325 }, // @public-round
  txDbmPerChain: 37,
  antennaAmslM: 12.5,
  antennaType: 'directional',
  gainDbi: 17,
  boresightDeg: 181,
  beamwidthDeg: 30,
  feederLossDb: 1.5,
  diversitySpacingM: 0,
  role: 'monitoring',
};

export const phoenix: AirVehicle = {
  name: 'ARACE Phoenix',
  txDbmPerChain: 30,
  gainDbi: 2,
  airframeLossDb: 2,
  feederLossDb: 0.5,
  altitudeAmslM: ftToM(3000),
  groundSpeedMps: 16,
};

export const env: LinkEnv = {
  freqHz: 2400e6,
  thresholdDbm: -98,
  mimoGainDb: 3,
  kFactor: 4 / 3,
  sigmaHM: 0.5,
  usableFraction: 0.6,
  usableWindowM: 5000,
};

export const leg: Leg = {
  start: beecroft.position,
  bearingDeg: 155,
  lengthM: 75e3,
};
