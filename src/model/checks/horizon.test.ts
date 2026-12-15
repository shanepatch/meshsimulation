import { describe, expect, it } from 'vitest';
import { radioHorizon } from '../propagation/tworay';
import { ftToM } from '../propagation/units';

/**
 * SPEC §7.1 radio horizon sanity checks on a 4/3 earth (a = 4/3 · 6,371 km).
 * The spec quotes values to 0.1 km, so each is checked to ±0.05 km (agreed with Shane, 15 Dec 2026).
 * Two link rows were corrected in spec v1.2 (50.5 → 50.6 km, 25.6 → 25.7 km): v1.1 summed rounded parts.
 */
const K = 4 / 3;
const TOL_M = 50;

const H = {
  mast: 25, // ship radio mast, m above waterline
  deck: ftToM(30), // flight deck
  cruise: ftToM(400), // logistics UAV cruise
  hover: ftToM(200), // logistics UAV strop hover
  usv15: 1.5,
  usv10: 1.0,
  tether: 150,
  relay4k: ftToM(4000),
  relay5k: ftToM(5000),
};

describe('SPEC §7.1 single-antenna horizon to sea level, √(2·a·h)', () => {
  const cases = (
    [
    ['25 m mast', H.mast, 20.6],
    ['30 ft deck', H.deck, 12.5],
    ['400 ft', H.cruise, 45.5],
    ['200 ft', H.hover, 32.2],
    ['USV antenna 1.5 m', H.usv15, 5.0],
    ['USV antenna 1.0 m', H.usv10, 4.1],
    ['150 m tether', H.tether, 50.5],
    ['4,000 ft', H.relay4k, 143.9],
    ['5,000 ft', H.relay5k, 160.9],
    ] as const
  ).map(([name, h, km]) => ({ name, h, km }));
  it.each(cases)('$name → $km km', ({ h, km: expectedKm }) => {
    const d = radioHorizon(h, 0, K);
    expect(Math.abs(d - expectedKm * 1000)).toBeLessThanOrEqual(TOL_M);
  });
});

describe('SPEC §7.1 link horizon table (sum of the two horizons)', () => {
  const cases = (
    [
    ['Ship mast (25 m) ↔ UAV at 400 ft', H.mast, H.cruise, 66.1],
    ['USV (1.5 m) ↔ UAV at 400 ft', H.usv15, H.cruise, 50.6],
    ['USV (1.5 m) ↔ ship mast (25 m)', H.usv15, H.mast, 25.7],
    ['USV (1.5 m) ↔ USV (1.5 m)', H.usv15, H.usv15, 10.1],
    ['Relay at 5,000 ft ↔ UAV at 400 ft', H.relay5k, H.cruise, 206.4],
    ['Relay at 5,000 ft ↔ ship mast (25 m)', H.relay5k, H.mast, 181.5],
    ['Ship mast (25 m) ↔ UAV hovering at 200 ft', H.mast, H.hover, 52.8],
    ] as const
  ).map(([name, h1, h2, km]) => ({ name, h1, h2, km }));
  it.each(cases)('$name → $km km', ({ h1, h2, km: expectedKm }) => {
    const d = radioHorizon(h1, h2, K);
    expect(Math.abs(d - expectedKm * 1000)).toBeLessThanOrEqual(TOL_M);
    // Symmetric in its two heights.
    expect(radioHorizon(h2, h1, K)).toBeCloseTo(d, 9);
  });

});
