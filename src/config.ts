/**
 * Map tile provider (same as the UAS Range Planner). Map tiles are the only external runtime requests.
 */
export const TILES = {
  url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  maxZoom: 18,
};

/** Initial map view: Beecroft and the sea to the east (reference mission area). */
export const INITIAL_VIEW = { center: [-35.05, 151.5] as [number, number], zoom: 8 };
