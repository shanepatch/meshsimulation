import { destination } from '../../propagation/geo';
import { nodeFromPlatform, type Library } from '../library';
import type { Scenario } from '../types';

/**
 * Built-in reference mission (SPEC §7.1), static snapshot for M5: the logistics UAV at 400 ft midway between
 * the two ships, the hardest point of the cruise for a ships-only network.
 * Geometry placeholder from Shane (16 Dec 2026): ship A 20 km east of Beecroft, ship B 100 km further east
 * (100 km apart; §7.1's 150 km is the original example). Lines marked @public-round are rounded by the
 * PUBLIC_BUILD build.
 */
export const BEECROFT_OP = { lat: -35.071368, lon: 150.830697 }; // @public-round
export const FT = 0.3048;

export function referenceScenario(lib: Library): Scenario {
  const shipA = destination(BEECROFT_OP, 90, 20e3);
  const shipB = destination(shipA, 90, 100e3);
  const mid = destination(shipA, 90, 50e3);
  const shipNode = (id: string, name: string, position: typeof shipA, role: 'c2' | 'endpoint') => ({
    ...nodeFromPlatform(lib, 'ship-mast', { id, name, position, role }),
    sat: { serviceId: 'starlink-welfare' },
  });
  const uav = {
    ...nodeFromPlatform(lib, 'arace-phoenix', { id: 'uav', name: 'Logistics UAV', position: mid, role: 'endpoint' as const, antennaHeightM: 400 * FT, headingDeg: 90 }),
    sat: { serviceId: 'velaris' },
  };
  return {
    version: 1,
    name: 'Reference mission: ship-to-ship delivery (midpoint snapshot)',
    env: { freqHz: 2.4e9, bandwidthHz: 5e6, kFactor: 4 / 3, pol: 'V', seaState: 3 },
    phy: { mimoGainDb: lib.mimoGainDb, marginDb: lib.marginDb },
    mac: { ...lib.mac },
    nodes: [shipNode('shipA', 'Ship A (sending)', shipA, 'c2'), shipNode('shipB', 'Ship B (receiving)', shipB, 'endpoint'), uav],
    classes: lib.classes.map((c) => ({ ...c })),
    flows: [
      { id: 'c2-up', classId: 'c2-up', src: 'shipA', dst: 'uav' },
      { id: 'c2-down', classId: 'c2-down', src: 'uav', dst: 'shipA' },
      { id: 'video', classId: 'video', src: 'uav', dst: 'shipA' },
    ],
    requirements: { ...lib.requirements },
    satellite: { policy: lib.defaultPolicy, internetDelayS: lib.internetDelayS, services: lib.services.map((x) => ({ ...x })) },
    ideal: true,
  };
}
