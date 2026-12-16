import type { scenario } from '../model';

/** Colour-blind-safe (Okabe–Ito based). The C2 source is always blue; other nodes take the rest in order. */
export const C2_COLOUR = '#0072B2';
const OTHERS = ['#E69F00', '#009E73', '#CC79A7', '#7B3FA0', '#D55E00', '#56B4E9', '#8C6D1F'];

export function colourFor(n: Pick<scenario.ScenarioNode, 'role'>, index: number): string {
  if (n.role === 'c2') return C2_COLOUR;
  return OTHERS[index % OTHERS.length]!;
}

/** PHY mode colours for links (lowest to highest rate), sequential. */
export const MODE_COLOURS = ['#9e0142', '#d53e4f', '#f46d43', '#fdae61', '#abdda4', '#66c2a5', '#3288bd', '#5e4fa2'];
export const FAIL_COLOUR = '#888888';
export const SAT_COLOUR = '#7B3FA0';
