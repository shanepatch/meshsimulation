import type { ObstacleDef } from '../types';

/** Built-in copy of public/data/obstacles.json (spec §5.5), used if the file can't be fetched. */
export const DEFAULT_OBSTACLES: ObstacleDef[] = [
  { id: 'hill60', name: 'Hill 60, Port Kembla', lat: -34.4866, lon: 150.9169, heightM: 71, allowanceM: 15, radiusM: 300, enabled: true, notes: 'Illowra trig' },
  { id: 'big-island', name: 'Big Island', lat: -34.49, lon: 150.9283, heightM: 16, allowanceM: 0, radiusM: 250, enabled: true },
  { id: 'martin-islet', name: 'Martin Islet', lat: -34.4944, lon: 150.9375, heightM: 13, allowanceM: 0, radiusM: 100, enabled: true },
  { id: 'flinders-islet', name: 'Flinders Islet', lat: -34.4544, lon: 150.925, heightM: 10, allowanceM: 0, radiusM: 100, enabled: true },
  { id: 'bass-islet', name: 'Bass Islet', lat: null, lon: null, heightM: 10, allowanceM: 0, radiusM: 100, enabled: true, notes: 'Near Flinders Islet; position to be confirmed' },
  { id: 'rocky-islet', name: 'Rocky Islet', lat: null, lon: null, heightM: 1, allowanceM: 0, radiusM: 50, enabled: true, notes: 'Negligible; position to be confirmed' },
];
