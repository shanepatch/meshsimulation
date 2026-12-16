import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { INITIAL_VIEW, TILES } from '../config';
import { dms } from './format';

/**
 * Map shell (SPEC §9): base tiles with the Range Planner's fallback coastline, the airspace layer from the
 * Range Planner's DAH GeoJSON, scale and cursor coordinates. Node, link and route layers arrive in M5c.
 */
export interface MapApi {
  map: L.Map;
  invalidate(): void;
}

interface AirspaceProps {
  designator: string;
  lower?: string;
  upper?: string;
  placeholder?: boolean;
}
const AIRSPACE_COLOUR = '#A0005A';

export function createMap(el: HTMLElement): MapApi {
  const map = L.map(el, { zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 120 }).setView(INITIAL_VIEW.center, INITIAL_VIEW.zoom);

  const tiles = L.tileLayer(TILES.url, { attribution: TILES.attribution, maxZoom: TILES.maxZoom }).addTo(map);
  map.createPane('coast').style.zIndex = '250';
  const coast = L.geoJSON(undefined, {
    pane: 'coast',
    style: { color: '#7d7766', weight: 1, fillColor: '#ece7da', fillOpacity: 1 },
    attribution: 'Coastline: Natural Earth',
  });
  fetch('./data/coastline.geojson')
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((g) => coast.addData(g))
    .catch(() => {
      /* no fallback data: map still works on tiles */
    });
  let tileOk = false;
  let tileErrors = 0;
  const notice = new L.Control({ position: 'topright' });
  notice.onAdd = () => {
    const d = L.DomUtil.create('div', 'map-notice');
    d.textContent = 'Map tiles unavailable: showing the fallback coastline.';
    return d;
  };
  tiles.on('tileload', () => (tileOk = true));
  tiles.on('tileerror', () => {
    if (!tileOk && ++tileErrors === 3) {
      coast.addTo(map);
      notice.addTo(map);
    }
  });
  if (!navigator.onLine) coast.addTo(map);

  const airspace = createAirspaceLayer(map);
  L.control.layers({ OpenStreetMap: tiles }, { Airspace: airspace, 'Coastline (fallback)': coast }, { collapsed: true }).addTo(map);
  L.control.scale({ position: 'bottomleft', imperial: false }).addTo(map);

  const coords = new L.Control({ position: 'bottomleft' });
  let coordsEl: HTMLElement;
  coords.onAdd = () => {
    coordsEl = L.DomUtil.create('div', 'map-coords');
    coordsEl.textContent = 'Move the cursor over the map';
    return coordsEl;
  };
  coords.addTo(map);
  map.on('mousemove', (e: L.LeafletMouseEvent) => {
    const { lat, lng } = e.latlng;
    coordsEl.textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)} · ${dms(lat, 'N', 'S')} ${dms(lng, 'E', 'W')}`;
  });

  return { map, invalidate: () => map.invalidateSize() };
}

function createAirspaceLayer(map: L.Map): L.GeoJSON {
  map.createPane('airspace').style.zIndex = '420';
  const layer = L.geoJSON(undefined, {
    pane: 'airspace',
    interactive: false,
    style: (f) => {
      const ph = !!(f?.properties as AirspaceProps | undefined)?.placeholder;
      return { color: ph ? '#6b6b6b' : AIRSPACE_COLOUR, weight: 2, dashArray: ph ? '3 6' : '10 5', fillColor: ph ? '#6b6b6b' : AIRSPACE_COLOUR, fillOpacity: 0.04 };
    },
    onEachFeature: (f, l) => {
      const p = f.properties as AirspaceProps;
      const notamOnly = /^notam$/i.test(p.lower?.trim() ?? '') && /^notam$/i.test(p.upper?.trim() ?? '');
      const limits = !notamOnly && (p.lower || p.upper) ? `${escapeHtml(p.lower || '?')} to ${escapeHtml(p.upper || '?')}` : '';
      const html = `${p.placeholder ? '<span class="ph">PLACEHOLDER</span><br>' : ''}<b>${escapeHtml(p.designator)}</b>${limits ? `<br>${limits}` : ''}`;
      l.bindTooltip(html, { permanent: true, direction: 'center', className: `airspace-label${p.placeholder ? ' placeholder' : ''}`, pane: 'airspace' });
    },
  }).addTo(map);
  fetch('./data/airspace.geojson')
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((g: GeoJSON.FeatureCollection) => layer.addData(g))
    .catch(() => {
      /* no airspace file: layer stays empty */
    });
  return layer;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}
