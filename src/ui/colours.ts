import type { scenario } from '../model';

/** Colour-blind-safe (Okabe–Ito based). The C2 source is always blue; other nodes take the rest in order. */
export const C2_COLOUR = '#0072B2';
const OTHERS = ['#E69F00', '#009E73', '#CC79A7', '#7B3FA0', '#D55E00', '#56B4E9', '#8C6D1F'];

export function colourFor(n: Pick<scenario.ScenarioNode, 'role'>, index: number): string {
  if (n.role === 'c2') return C2_COLOUR;
  return OTHERS[index % OTHERS.length]!;
}

/** PHY mode colours for links, lowest to highest rate (red = slow, dark blue = fast; ColorBrewer RdBu). */
export const MODE_COLOURS = ['#b2182b', '#d6604d', '#f4a582', '#d8b365', '#92c5de', '#4393c3', '#2166ac', '#053061'];
export const FAIL_COLOUR = '#888888';
export const SAT_COLOUR = '#7B3FA0';
/** Sequential one-hue ramp (light → dark blue) for sweep heatmaps. */
export const SEQ_RAMP = ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'];
/** Requirement not met (shading on time charts). */
export const NOT_MET_FILL = 'rgba(179, 38, 30, 0.14)';
