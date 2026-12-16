import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { INITIAL_VIEW, TILES } from '../config';
import type { scenario } from '../model';
import { colourFor, FAIL_COLOUR, MODE_COLOURS, SAT_COLOUR } from './colours';
import { alt, db, dist, dms, rate } from './format';

/**
 * Map (SPEC §9): base tiles with the Range Planner's fallback coastline, the airspace layer from its DAH
 * GeoJSON, nodes (draggable), mesh links coloured by the 95 % PHY mode and weighted by traffic (one-way or
 * failed links dashed), hearing (interference) pairs on demand, and satellite/internet paths drawn
 * schematically to a satellite symbol above the network. The map draws results; it does no maths.
 */
export interface MapApi {
  map: L.Map;
  invalidate(): void;
  render(s: scenario.Scenario, a: scenario.ScenarioAnalysis, modes: readonly { id: string; label: string }[]): void;
  /** Highlight one flow's route (null clears). */
  highlight(flowId: string | null): void;
  fit(): void;
  /** Mission track (M6) drawn under the nodes; nodes in `locked` follow the mission and can't be dragged. */
  setMission(track: { lat: number; lon: number }[] | null, locked: ReadonlySet<string>): void;
}

export interface MapHooks {
  onNodeMoved?(id: string, lat: number, lon: number): void;
  onSelectLink?(aId: string, bId: string): void;
  onSelectNode?(id: string): void;
}

const KIND_GLYPH: Record<string, string> = { ground: '▲', ship: '⛴', usv: '◆', uav: '✈' };

interface AirspaceProps {
  designator: string;
  lower?: string;
  upper?: string;
  placeholder?: boolean;
}
const AIRSPACE_COLOUR = '#A0005A';

export function createMap(el: HTMLElement, hooks: MapHooks = {}): MapApi {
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
  const hearLayer = L.layerGroup();
  const failLayer = L.layerGroup().addTo(map);
  const linkLayer = L.layerGroup().addTo(map);
  const satLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);
  const nodeLayer = L.layerGroup().addTo(map);
  L.control
    .layers(
      { OpenStreetMap: tiles },
      { 'Mesh links': linkLayer, 'Failed / one-way links': failLayer, 'Hearing (interference) range': hearLayer, 'Satellite paths': satLayer, Airspace: airspace, 'Coastline (fallback)': coast },
      { collapsed: true },
    )
    .addTo(map);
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

  const legend = new L.Control({ position: 'bottomright' });
  let legendEl: HTMLDetailsElement;
  legend.onAdd = () => {
    legendEl = L.DomUtil.create('details', 'map-legend') as HTMLDetailsElement;
    legendEl.open = false;
    L.DomEvent.disableClickPropagation(legendEl);
    return legendEl;
  };
  legend.addTo(map);
  const drawLegend = (modes: readonly { label: string }[]) => {
    legendEl.innerHTML =
      `<summary>Legend</summary><div class="lg-title">Link colour: PHY mode at the 95 % planning rate (weaker direction)</div>` +
      modes.map((m, i) => `<div><span class="lg-line" style="background:${MODE_COLOURS[i % MODE_COLOURS.length]}"></span>${escapeHtml(m.label)}</div>`).join('') +
      `<div><span class="lg-dash" style="border-color:${FAIL_COLOUR}"></span>Not usable 95 % of the time (both ways)</div>` +
      `<div><span class="lg-dash"></span>Usable one way only (not routed)</div>` +
      `<div><span class="lg-dash" style="border-color:${SAT_COLOUR}"></span>Satellite / internet path (schematic)</div>` +
      `<div class="lg-title">Line width: traffic carried</div>`;
  };

  let last: { s: scenario.Scenario; a: scenario.ScenarioAnalysis } | null = null;
  const trackLayer = L.layerGroup().addTo(map);
  let locked: ReadonlySet<string> = new Set();
  let highlighted: string | null = null;
  let fitted = false;

  function fit() {
    if (!last || !last.s.nodes.length) return;
    const pts = last.s.nodes.map((n) => [n.position.lat, n.position.lon] as L.LatLngTuple);
    if (last.a.backhaul.attachments.length) pts.push(satAnchor(last.s));
    map.fitBounds(L.latLngBounds(pts).pad(0.1), { paddingTopLeft: [40, 60], paddingBottomRight: [legendEl?.open ? 300 : 40, 40] });
  }

  function satAnchor(s: scenario.Scenario): L.LatLngTuple {
    const b = L.latLngBounds(s.nodes.map((n) => [n.position.lat, n.position.lon] as L.LatLngTuple));
    const dLat = Math.max(0.15, (b.getNorth() - b.getSouth()) * 0.6);
    return [b.getNorth() + dLat, b.getCenter().lng];
  }

  function render(s: scenario.Scenario, a: scenario.ScenarioAnalysis, modes: readonly { id: string; label: string }[]) {
    last = { s, a };
    drawLegend(modes);
    const pos = new Map(s.nodes.map((n) => [n.id, [n.position.lat, n.position.lon] as L.LatLngTuple]));
    const name = new Map(s.nodes.map((n) => [n.id, n.name]));
    const loads = a.allocation.linkLoadBps;
    const maxLoad = Math.max(1, ...[...loads.values()]);
    const modeIdx = (id: string | undefined) => (id ? modes.findIndex((m) => m.id === id) : -1);

    linkLayer.clearLayers();
    failLayer.clearLayers();
    hearLayer.clearLayers();
    for (const l of a.links) {
      const p1 = pos.get(l.aId);
      const p2 = pos.get(l.bId);
      if (!p1 || !p2) continue;
      const both = l.ab.usable && l.ba.usable;
      const weaker = l.ab.rate.rate95Bps <= l.ba.rate.rate95Bps ? l.ab : l.ba;
      const load = (loads.get(`${l.aId}>${l.bId}`) ?? 0) + (loads.get(`${l.bId}>${l.aId}`) ?? 0);
      const tip =
        `<b>${escapeHtml(name.get(l.aId)!)} ↔ ${escapeHtml(name.get(l.bId)!)}</b> · ${dist(l.distanceM)}<br>` +
        dirLine(name.get(l.aId)!, name.get(l.bId)!, l.ab) +
        dirLine(name.get(l.bId)!, name.get(l.aId)!, l.ba) +
        (load > 0 ? `Traffic ${rate(load)}<br>` : '') +
        `<i>Click for the full budget</i>`;
      if (both) {
        const c = MODE_COLOURS[modeIdx(weaker.rate.mode95?.id) % MODE_COLOURS.length] ?? FAIL_COLOUR;
        L.polyline([p1, p2], { color: c, weight: 3 + (8 * load) / maxLoad, opacity: 0.9 })
          .bindTooltip(tip, { sticky: true })
          .on('click', () => hooks.onSelectLink?.(l.aId, l.bId))
          .addTo(linkLayer);
      } else {
        const oneWay = l.ab.usable || l.ba.usable;
        L.polyline([p1, p2], { color: oneWay ? '#333' : FAIL_COLOUR, weight: 1.5, dashArray: '6 6', opacity: 0.7 })
          .bindTooltip(tip, { sticky: true })
          .on('click', () => hooks.onSelectLink?.(l.aId, l.bId))
          .addTo(failLayer);
      }
    }
    const heardPairs = new Set<string>();
    for (const [t, r] of a.hears) {
      const k = [t, r].sort().join('|');
      if (heardPairs.has(k)) continue;
      heardPairs.add(k);
      const p1 = pos.get(t);
      const p2 = pos.get(r);
      if (p1 && p2) L.polyline([p1, p2], { color: '#b8860b', weight: 1, dashArray: '2 5' }).bindTooltip(`${escapeHtml(name.get(t)!)} and ${escapeHtml(name.get(r)!)} hear each other (interference range)`, { sticky: true }).addTo(hearLayer);
    }

    satLayer.clearLayers();
    if (a.backhaul.attachments.length) {
      const anchor = satAnchor(s);
      const used = new Map<string, number>();
      for (const e of a.backhaul.edges) {
        const ld = loads.get(e.id) ?? 0;
        used.set(e.tx, (used.get(e.tx) ?? 0) + ld);
        used.set(e.rx, (used.get(e.rx) ?? 0) + ld);
      }
      L.marker(anchor, { icon: L.divIcon({ className: 'sat-icon', html: '🛰', iconSize: [28, 28], iconAnchor: [14, 14] }), interactive: false }).addTo(satLayer);
      for (const at of a.backhaul.attachments) {
        const p = pos.get(at.nodeId);
        if (!p) continue;
        const svc = s.satellite.services.find((x) => x.id === at.serviceId);
        const ld = used.get(at.nodeId) ?? 0;
        const tip =
          `<b>${escapeHtml(name.get(at.nodeId)!)}</b>: ${escapeHtml(svc?.label ?? at.serviceId)}<br>` +
          (at.elevationDeg !== undefined ? `Elevation ${at.elevationDeg.toFixed(1)}°, azimuth ${Math.round(at.azimuthDeg!)}°T<br>` : '') +
          `One pass ${Math.round(at.passDelayS * 1000)} ms` +
          (at.visible ? '' : `<br><b>No service:</b> ${at.reasons.map(escapeHtml).join('; ')}`) +
          (ld > 0 ? `<br>Traffic ${rate(ld)}` : '') +
          `<br><i>Schematic: not the satellite's real position</i>`;
        L.polyline([p, anchor], { color: at.visible ? SAT_COLOUR : FAIL_COLOUR, weight: ld > 0 ? 3 : 1.5, dashArray: '8 6', opacity: at.visible ? 0.85 : 0.6 })
          .bindTooltip(tip, { sticky: true })
          .addTo(satLayer);
      }
    }

    nodeLayer.clearLayers();
    s.nodes.forEach((n, i) => {
      const c = colourFor(n, i);
      const fixed = locked.has(n.id);
      const m = L.marker([n.position.lat, n.position.lon], {
        draggable: !fixed,
        title: n.name,
        icon: L.divIcon({
          className: 'node-icon',
          html: `<span class="node-dot" style="background:${c}">${KIND_GLYPH[n.kind] ?? '●'}</span><span class="node-label">${escapeHtml(n.name)}</span>`,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        }),
      });
      m.bindTooltip(`<b>${escapeHtml(n.name)}</b><br>${alt(n.antennaHeightM)} ${n.kind === 'ship' || n.kind === 'usv' ? 'above waterline' : 'AMSL'}${n.sat ? `<br>${escapeHtml(s.satellite.services.find((x) => x.id === n.sat!.serviceId)?.label ?? '')}` : ''}<br><i>${fixed ? 'Follows the mission: use the time slider' : 'Drag to move'}</i>`, { direction: 'top', offset: [0, -12] });
      m.on('dragend', () => {
        const p = m.getLatLng();
        hooks.onNodeMoved?.(n.id, p.lat, p.lng);
      });
      m.on('click', () => hooks.onSelectNode?.(n.id));
      m.addTo(nodeLayer);
    });
    drawRoute();
    if (!fitted) {
      fitted = true;
      fit();
    }
  }

  function drawRoute() {
    routeLayer.clearLayers();
    if (!last || !highlighted) return;
    const { s, a } = last;
    const pos = new Map(s.nodes.map((n) => [n.id, [n.position.lat, n.position.lon] as L.LatLngTuple]));
    const anchor = satAnchor(s);
    for (const f of a.allocation.flows.filter((x) => x.flow.id === highlighted || x.redundantOf === highlighted)) {
      for (const l of f.route?.links ?? []) {
        const p1 = pos.get(l.tx);
        const p2 = pos.get(l.rx);
        if (!p1 || !p2) continue;
        const pts = l.kind === 'backhaul' ? [p1, anchor, p2] : [p1, p2];
        L.polyline(pts, { color: '#000', weight: 9, opacity: 0.25, interactive: false }).addTo(routeLayer);
        L.polyline(pts, { color: '#ffbf47', weight: 4, opacity: 1, interactive: false }).addTo(routeLayer);
      }
    }
  }

  return {
    map,
    invalidate: () => map.invalidateSize(),
    render,
    highlight(id) {
      highlighted = id;
      drawRoute();
    },
    fit,
    setMission(track, lk) {
      locked = lk;
      trackLayer.clearLayers();
      if (track && track.length > 1)
        L.polyline(
          track.map((p) => [p.lat, p.lon] as L.LatLngTuple),
          { color: '#1b1b1b', weight: 2, dashArray: '2 6', opacity: 0.8, interactive: false },
        ).addTo(trackLayer);
    },
  };
}

function dirLine(from: string, to: string, d: scenario.ScenarioAnalysis['links'][number]['ab']): string {
  return `${escapeHtml(from)} → ${escapeHtml(to)}: SNR ${db(d.meanSnrDb).replace(' dB', '')} dB mean, ${db(d.p5SnrDb).replace(' dB', '')} dB p5 · ${d.rate.mode95 ? `${escapeHtml(d.rate.mode95.label)}, ${rate(d.rate.rate95Bps)}` : 'not usable'}<br>`;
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
  });
  // Off by default here (context, not a result); switch on from the layer control.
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
