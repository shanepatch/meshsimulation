import { destination } from '../../propagation/geo';
import { nodeFromPlatform, type Library } from '../library';
import type { LogisticsMission, Scenario } from '../types';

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

/**
 * A logistics mission for an existing scenario, from the preset defaults: the first UAV flies from the C2
 * node (or the first ship) to the last other ship. Phoenix performance when the UAV has no platform figures.
 * Returns null when the scenario has no UAV or not two other nodes.
 */
export function defaultLogisticsMission(s: Scenario, lib: Library): LogisticsMission | null {
  const uav = s.nodes.find((n) => n.kind === 'uav' && n.role === 'endpoint') ?? s.nodes.find((n) => n.kind === 'uav');
  const others = s.nodes.filter((n) => n.id !== uav?.id);
  const launch = others.find((n) => n.role === 'c2' && n.kind === 'ship') ?? others.find((n) => n.kind === 'ship') ?? others[0];
  const recv = [...others].reverse().find((n) => n.id !== launch?.id && n.kind === 'ship') ?? [...others].reverse().find((n) => n.id !== launch?.id);
  if (!uav || !launch || !recv) return null;
  const d = lib.missionDefaults;
  const p = lib.platforms.find((x) => x.id === uav.platformId && x.cruiseSpeedMps) ?? lib.platforms.find((x) => x.id === 'arace-phoenix');
  if (!p?.cruiseSpeedMps || !p.enduranceS || !p.maxRangeM || !p.verticalSpeedMps) throw new Error('No UAV preset with performance figures');
  return {
    template: 'logistics',
    uavId: uav.id,
    launchId: launch.id,
    receiveId: recv.id,
    deckAltM: d.deckAltM,
    cruiseAltM: d.cruiseAltM,
    delivery: d.delivery,
    hoverAltM: d.hoverAltM,
    holdS: d.holdS,
    cruiseSpeedMps: p.cruiseSpeedMps,
    verticalSpeedMps: p.verticalSpeedMps,
    turnRateDegS: d.turnRateDegS,
    returnToLaunch: true,
    stepS: d.stepS,
    enduranceS: p.enduranceS,
    maxRangeM: p.maxRangeM,
    landingReserveFraction: d.landingReserveFraction,
  };
}

/**
 * The reference mission as a time-stepped logistics delivery (SPEC §7.1, M6): the UAV launches from ship A's
 * deck, cruises at 400 ft to ship B, hovers at 200 ft for the delivery and returns. Both ships stationary
 * by default (give ship B a `velocity` to make it steam). Phoenix figures from the operator manual with a
 * 30 % landing reserve (Shane, 16 Dec 2026).
 */
export function referenceMission(lib: Library): Scenario {
  const s = referenceScenario(lib);
  const d = lib.missionDefaults;
  const shipA = s.nodes.find((n) => n.id === 'shipA')!;
  const nodes = s.nodes.map((n) => (n.id === 'uav' ? { ...n, position: shipA.position, antennaHeightM: d.deckAltM } : n));
  return {
    ...s,
    name: 'Reference mission: ship-to-ship delivery',
    nodes,
    ideal: true,
    seed: d.seed,
    mission: defaultLogisticsMission(s, lib)!,
  };
}
