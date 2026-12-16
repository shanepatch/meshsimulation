import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { mesh, scenario } from '../model';
import type { Store } from '../state/store';
import { colourFor, MODE_COLOURS } from './colours';
import { h } from './dom';
import { db, dbm, dist, ms, pct, rate, times } from './format';
import type { ModelClient } from './modelClient';
import { toRange, toRate, units } from './units';
import { createMissionPane, createSweepPane, linkModeChart } from './missionViews';
import type { mission } from '../model';

type Analysis = scenario.ScenarioAnalysis;
type Scenario = scenario.Scenario;

/**
 * Results under the map (SPEC §9): flows and flags, network (airtime per node, cliques, satellite
 * resources), the link inspector, and charts. Everything shown comes from the worker's analysis.
 */
type TabId = 'flows' | 'mission' | 'network' | 'link' | 'charts' | 'sweep';
const TABS: { id: TabId; label: string }[] = [
  { id: 'flows', label: 'Flows and flags' },
  { id: 'mission', label: 'Mission' },
  { id: 'network', label: 'Network' },
  { id: 'link', label: 'Link inspector' },
  { id: 'charts', label: 'Charts' },
  { id: 'sweep', label: 'Sweeps' },
];

export interface BottomApi {
  update(s: Scenario, a: Analysis, timeS: number | null): void;
  setMission(r: mission.MissionResult | null): void;
  showLink(aId: string, bId: string): void;
}

export function createBottom(
  root: HTMLElement,
  o: { store: Store; client: ModelClient; runner: ModelClient; lib: scenario.Library; onHighlight(flowId: string | null): void; onTime(t: number): void },
): BottomApi {
  let run: mission.MissionResult | null = null;
  let timeS: number | null = null;
  let modeChart: uPlot | null = null;
  let active: TabId = 'flows';
  let last: { s: Scenario; a: Analysis } | null = null;
  let link: [string, string] | null = null;
  let highlighted: string | null = null;
  const panes = new Map<TabId, HTMLElement>();
  for (const t of TABS) panes.set(t.id, h('div', { class: 'pane pane-scroll', id: `pane-${t.id}`, role: 'tabpanel' }));
  const buttons = TABS.map((t) => h('button', { type: 'button', role: 'tab', class: 'tab', id: `tab-${t.id}`, onclick: () => select(t.id) }, t.label));
  root.replaceChildren(h('div', { class: 'tabbar', role: 'tablist' }, ...buttons), ...panes.values());
  const charts = createCharts(panes.get('charts')!, o);
  const missionPane = createMissionPane(panes.get('mission')!, { onTime: o.onTime });
  const sweepPane = createSweepPane(panes.get('sweep')!, { runner: o.runner, store: o.store, lib: o.lib });

  function select(id: TabId) {
    active = id;
    TABS.forEach((t, i) => buttons[i]!.setAttribute('aria-selected', String(t.id === id)));
    for (const [k, p] of panes) p.hidden = k !== id;
    draw();
  }

  function draw() {
    if (active === 'sweep') return sweepPane.visible();
    if (!last) return;
    const { s, a } = last;
    const pane = panes.get(active)!;
    if (active === 'mission') return missionPane.update(o.store.get(), run, timeS);
    if (active === 'flows') pane.replaceChildren(flowsView(s, a));
    else if (active === 'network') pane.replaceChildren(networkView(s, a));
    else if (active === 'link') {
      modeChart?.destroy();
      modeChart = null;
      pane.replaceChildren(linkView(s, a));
      if (run && link) {
        const host = h('div', { class: 'chart-host mode-time' });
        pane.append(host);
        modeChart = linkModeChart(host, run, link[0], link[1], o.lib.modes, (id) => name(s, id), timeS);
      }
    }
    else charts.update(s, a);
  }

  const name = (s: Scenario, id: string) => s.nodes.find((n) => n.id === id)?.name ?? id;

  function flowsView(s: Scenario, a: Analysis): HTMLElement {
    const rtt = mesh.c2RoundTrips(a.allocation.flows);
    const ideal = new Map(a.ideal?.flows.map((f) => [f.flow.id, f]) ?? []);
    const cls = (id: string) => s.flows.find((f) => f.id === (id.split('@')[0] ?? id))?.classId ?? '';
    const routeText = (f: Analysis['allocation']['flows'][number]) =>
      f.route ? f.route.links.map((l, i) => (i === 0 ? name(s, l.tx) : '') + (l.kind === 'backhaul' ? ' ⇢ satellite ⇢ ' : ' → ') + name(s, l.rx)).join('') : 'no route';
    const rows = a.allocation.flows.map((f) => {
      const ok = f.demandMet;
      const tr = h(
        'tr',
        { class: `${ok ? '' : 'critical'} ${highlighted === (f.redundantOf ?? f.flow.id) ? 'selected' : ''}`, onclick: () => toggleHighlight(f.redundantOf ?? f.flow.id) },
        h('td', {}, f.flow.id, f.redundantOf ? h('span', { class: 'muted' }, ' (redundant)') : null),
        h('td', {}, s.classes.find((c) => c.id === cls(f.flow.id))?.label ?? ''),
        h('td', { class: 'num' }, String(f.flow.priority)),
        h('td', { class: 'route' }, routeText(f)),
        h('td', { class: 'num' }, rate(f.deliveredBps)),
        h('td', { class: 'num' }, rate(f.flow.demandBps)),
        h('td', { class: 'num' }, rate(f.achievableBps)),
        h('td', { class: 'num' }, a.ideal ? rate(ideal.get(f.flow.id)?.servedBps ?? NaN) : '—'),
        h('td', { class: 'num' }, !f.route ? '—' : Number.isFinite(f.latencyS) ? ms(f.latencyS) : 'saturated'),
        h('td', { class: 'num' }, f.flow.isC2 && f.route ? ms(rtt.get(f.flow.id) ?? NaN) : ''),
        h('td', { class: 'num' }, f.route ? pct(f.availability, 2) : '—'),
        h('td', {}, f.bottleneckLink ? (f.bottleneckLink.kind === 'backhaul' ? 'satellite' : `${name(s, f.bottleneckLink.tx)} → ${name(s, f.bottleneckLink.rx)}`) : '—'),
      );
      return tr;
    });
    const flags = a.flags.length
      ? h('ul', { class: 'flags' }, ...a.flags.map((f) => h('li', {}, f.message)))
      : h('p', { class: 'ok-line' }, 'All requirements met: C2 margin, C2 round trip, failsafe timeout and minimum video rate.');
    const al = a.allocation;
    return h(
      'div',
      {},
      h(
        'p',
        { class: 'pane-note' },
        `C2 margin ${times(al.c2Margin)} (requirement ${times(s.requirements.c2MarginFactor, 1)})`,
        a.ideal ? ` · ideal multi-path ${times(a.ideal.c2Margin)}` : '',
        ` · policy: ${s.satellite.policy === 'meshPreferred' ? 'mesh preferred' : s.satellite.policy === 'satPreferred' ? 'satellite preferred' : 'both (redundant C2)'}`,
        ` · click a row to highlight its route`,
      ),
      flags,
      h(
        'table',
        { class: 'events' },
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            ...['Flow', 'Class', 'Pri.', 'Route', 'Delivered', 'Demand', 'Achievable', 'Ideal', 'Latency (one way)', 'C2 round trip', 'Availability', 'Bottleneck'].map((t) => h('th', {}, t)),
          ),
        ),
        h('tbody', {}, ...rows),
      ),
      h('p', { class: 'help' }, 'Achievable: rate the flow could reach in the airtime left by higher-priority classes. Availability: satellite services on the route (mesh capacity is already the 95 % planning rate). Latency: slot delay, serialisation and priority queueing per hop (SPEC §6.7a); "saturated" means demand exceeds the capacity left for it.'),
    );
  }

  function toggleHighlight(id: string) {
    highlighted = highlighted === id ? null : id;
    o.onHighlight(highlighted);
    draw();
  }

  function networkView(s: Scenario, a: Analysis): HTMLElement {
    const al = a.allocation;
    const maxAir = Math.max(0.01, ...al.nodes.map((n) => n.txAirtime + n.busyHearing));
    const nodeRows = al.nodes.map((n) => {
      const sn = s.nodes.find((x) => x.id === n.id);
      return h(
        'tr',
        {},
        h('td', {}, h('span', { class: 'dot', style: `background:${sn ? colourFor(sn, s.nodes.indexOf(sn)) : '#888'}` }), name(s, n.id)),
        h(
          'td',
          { class: 'bar-cell' },
          h('span', { class: 'bar tx', style: `width:${(100 * n.txAirtime) / maxAir}%`, title: `Transmitting ${pct(n.txAirtime, 1)}` }),
          h('span', { class: 'bar heard', style: `width:${(100 * n.busyHearing) / maxAir}%`, title: `Hearing others ${pct(n.busyHearing, 1)}` }),
        ),
        h('td', { class: 'num' }, pct(n.txAirtime, 1)),
        h('td', { class: 'num' }, pct(n.busyHearing, 1)),
        h('td', {}, n.relays.join(', ') || '—'),
      );
    });
    const cliqueRows = al.cliques.map((c, i) =>
      h(
        'tr',
        {},
        h('td', {}, `Q${i + 1}`),
        h('td', {}, c.links.map((l) => `${name(s, l.tx)}→${name(s, l.rx)}`).join(', ')),
        h('td', { class: 'num' }, String(c.domainSize)),
        h('td', { class: 'num' }, c.eta.toFixed(2)),
        h('td', { class: 'num' }, pct(c.capacity, 1)),
        h('td', { class: 'num' }, pct(c.used, 1)),
        h('td', { class: 'num' }, pct(c.used / c.capacity, 0)),
      ),
    );
    const resRows = al.backhaulResources.map((r) =>
      h('tr', {}, h('td', {}, `${name(s, r.id.split(':')[0]!)} ${r.id.endsWith(':up') ? 'uplink' : 'downlink'}`), h('td', { class: 'num' }, rate(r.capacityBps)), h('td', { class: 'num' }, rate(r.loadBps)), h('td', { class: 'num' }, pct(r.loadBps / r.capacityBps, 0))),
    );
    const att = a.backhaul.attachments.map((t) =>
      h(
        'tr',
        { class: t.visible ? '' : 'critical' },
        h('td', {}, name(s, t.nodeId)),
        h('td', {}, s.satellite.services.find((x) => x.id === t.serviceId)?.label ?? t.serviceId),
        h('td', { class: 'num' }, t.elevationDeg !== undefined ? `${t.elevationDeg.toFixed(1)}°` : '—'),
        h('td', { class: 'num' }, ms(t.passDelayS)),
        h('td', {}, t.visible ? 'OK' : t.reasons.join('; ')),
      ),
    );
    const th = (...t: string[]) => h('thead', {}, h('tr', {}, ...t.map((x) => h('th', {}, x))));
    return h(
      'div',
      { class: 'grid2' },
      h(
        'div',
        {},
        h('h3', { class: 'sub' }, 'Airtime per node'),
        h('table', { class: 'events' }, th('Node', '', 'Transmitting', 'Hearing', 'Relays'), h('tbody', {}, ...nodeRows)),
        h('h3', { class: 'sub' }, 'Satellite / internet attachments'),
        att.length ? h('table', { class: 'events' }, th('Node', 'Service', 'Elevation', 'One pass', 'Status'), h('tbody', {}, ...att)) : h('p', { class: 'muted' }, 'None'),
      ),
      h(
        'div',
        {},
        h('h3', { class: 'sub' }, 'Cliques of interfering links in use (SPEC §6.3–6.4)'),
        cliqueRows.length
          ? h('table', { class: 'events' }, th('', 'Links', 'N', 'η(N)', 'Usable airtime', 'Used', 'Load'), h('tbody', {}, ...cliqueRows))
          : h('p', { class: 'muted' }, 'No mesh links carry traffic.'),
        h('h3', { class: 'sub' }, 'Satellite resources'),
        resRows.length ? h('table', { class: 'events' }, th('Resource', 'Capacity', 'Load', 'Use'), h('tbody', {}, ...resRows)) : h('p', { class: 'muted' }, 'No satellite traffic.'),
      ),
    );
  }

  function linkView(s: Scenario, a: Analysis): HTMLElement {
    const pairs = a.links.map((l) => [l.aId, l.bId] as [string, string]);
    if (!link || !pairs.some(([x, y]) => x === link![0] && y === link![1])) {
      // Default: the busiest link, else the first usable one, else the first.
      const load = (x: (typeof a.links)[number]) => (a.allocation.linkLoadBps.get(`${x.aId}>${x.bId}`) ?? 0) + (a.allocation.linkLoadBps.get(`${x.bId}>${x.aId}`) ?? 0);
      const best = [...a.links].sort((x, y) => load(y) - load(x) || Number(y.ab.usable && y.ba.usable) - Number(x.ab.usable && x.ba.usable))[0];
      link = best ? [best.aId, best.bId] : null;
    }
    const sel = h('select', { 'aria-label': 'Link', onchange: () => ((link = sel.value.split('|') as [string, string]), draw()) }, ...pairs.map(([x, y]) => h('option', { value: `${x}|${y}` }, `${name(s, x)} ↔ ${name(s, y)}`)));
    if (link) sel.value = link.join('|');
    const l = a.links.find((x) => link && x.aId === link[0] && x.bId === link[1]);
    if (!l) return h('p', { class: 'muted' }, 'No links.');
    const A = a.nodes.find((n) => n.id === l.aId)!;
    const B = a.nodes.find((n) => n.id === l.bId)!;
    const t = l.terms;
    const row = (label: string, ab: string, ba: string, note = '') => h('tr', {}, h('td', {}, label), h('td', { class: 'num' }, ab), h('td', { class: 'num' }, ba), h('td', { class: 'muted' }, note));
    const same = (label: string, v: string, note = '') => row(label, v, v, note);
    const neg = (x: number) => db(-x);
    const dir = [l.ab, l.ba];
    const modeShares = (d: typeof l.ab) =>
      Object.entries(d.rate.modeFractions)
        .filter(([, f]) => f > 0.0005)
        .map(([id, f]) => `${o.lib.modes.find((m) => m.id === id)?.label ?? 'no mode'} ${pct(f, 1)}`)
        .join(', ');
    const cliques = a.allocation.cliques.map((c, i) => [c, i] as const).filter(([c]) => c.links.some((x) => (x.tx === l.aId && x.rx === l.bId) || (x.tx === l.bId && x.rx === l.aId)));
    return h(
      'div',
      {},
      h('div', { class: 'pane-controls' }, sel, h('span', { class: 'muted' }, `${dist(l.distanceM)} · LOS ${pct(l.losFraction, 0)} of the time · ${t.branches === 2 ? 'two antenna heights (MRC)' : 'one antenna height'}`)),
      h(
        'table',
        { class: 'events budget' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Term (SPEC §5.3)'), h('th', {}, `${A.name} → ${B.name}`), h('th', {}, `${B.name} → ${A.name}`), h('th', {}, 'Note'))),
        h(
          'tbody',
          {},
          row('Tx power per chain', dbm(A.radio.txDbmPerChain), dbm(B.radio.txDbmPerChain)),
          row('Tx antenna gain', db(A.antenna.peakGainDbi), db(B.antenna.peakGainDbi)),
          row('Tx feeder + other losses', neg(A.antenna.feederLossDb + A.extraLossDb + A.bankLossDb), neg(B.antenna.feederLossDb + B.extraLossDb + B.bankLossDb)),
          row('Tx horizontal pattern', neg(t.hPatternADb), neg(t.hPatternBDb)),
          row('Rx antenna gain', db(B.antenna.peakGainDbi), db(A.antenna.peakGainDbi)),
          row('Rx feeder + other losses', neg(B.antenna.feederLossDb + B.extraLossDb + B.bankLossDb), neg(A.antenna.feederLossDb + A.extraLossDb + A.bankLossDb)),
          row('Rx horizontal pattern', neg(t.hPatternBDb), neg(t.hPatternADb)),
          same('Free-space loss', neg(t.fsplDb)),
          same('Path gain, mean (two-ray, pattern, blockage)', db(t.pathGainMeanDb), 'over antenna motion'),
          same('Path gain, 5th percentile', db(t.pathGainP5Db)),
          same('  of which wave blockage (mean)', neg(t.waveBlockageMeanDb), 'approximate breakdown'),
          same('  of which elevation pattern (direct)', neg(t.elevationPatternDirectDb), 'approximate breakdown'),
          same('Obstacle', neg(t.obstacleDb), t.obstacleName ?? ''),
          same('MIMO / MRC', db(t.mimoDb), t.branches === 2 ? 'MRC replaces the 3 dB (SPEC §4.6)' : 'assumed'),
          row('Received power, mean', dbm(dir[0]!.meanPrDbm), dbm(dir[1]!.meanPrDbm)),
          row('Received power, 5th percentile', dbm(dir[0]!.p5PrDbm), dbm(dir[1]!.p5PrDbm)),
          row('Noise + interference', dbm(dir[0]!.noiseDbm), dbm(dir[1]!.noiseDbm), `${s.env.bandwidthHz / 1e6} MHz, NF derived`),
          row('SNR, mean', db(dir[0]!.meanSnrDb), db(dir[1]!.meanSnrDb)),
          row('SNR, 5th percentile', db(dir[0]!.p5SnrDb), db(dir[1]!.p5SnrDb)),
          row('Mode at 95 % (planning)', dir[0]!.rate.mode95?.label ?? 'none', dir[1]!.rate.mode95?.label ?? 'none', `margin ${s.phy.marginDb} dB`),
          row('Planning rate (95 %)', rate(dir[0]!.rate.rate95Bps), rate(dir[1]!.rate.rate95Bps)),
          row('Mean PHY rate', rate(dir[0]!.rate.meanRateBps), rate(dir[1]!.rate.meanRateBps)),
          row('Time in each mode', modeShares(dir[0]!), modeShares(dir[1]!)),
        ),
      ),
      h(
        'p',
        { class: 'help' },
        cliques.length
          ? `In use and part of ${cliques.map(([c, i]) => `Q${i + 1} (load ${pct(c.used / c.capacity, 0)} of ${pct(c.capacity, 1)} usable airtime)`).join(', ')}.`
          : l.ab.usable && l.ba.usable
            ? 'Usable both ways but carrying no traffic.'
            : 'Not usable both ways at the 95 % planning rate, so not routed (SPEC §6.2).',
      ),
    );
  }

  select('flows');
  return {
    update(s, a, t) {
      last = { s, a };
      timeS = t;
      draw();
    },
    setMission(r) {
      run = r;
      draw();
    },
    showLink(aId, bId) {
      link = [aId, bId];
      select('link');
    },
  };
}

/** Charts tab: received power and planning rate along the moving node's leg; usable airtime against N. */
function createCharts(pane: HTMLElement, o: { client: ModelClient; lib: scenario.Library }) {
  const controls = h('div', { class: 'pane-controls' });
  const left = h('div', { class: 'chart-host' });
  const right = h('div', { class: 'chart-host' });
  const rateHost = h('div', { class: 'chart-host' });
  pane.replaceChildren(controls, h('div', { class: 'grid3' }, left, rateHost, right));
  let prChart: uPlot | null = null;
  let rtChart: uPlot | null = null;
  let etaChart: uPlot | null = null;
  let seq = 0;
  let sel = { moving: '', from: '', to: '' };

  function update(s: Scenario, _a: Analysis) {
    const uavs = s.nodes.filter((n) => n.kind === 'uav');
    if (!uavs.length) {
      controls.replaceChildren(h('span', { class: 'muted' }, 'Add a UAV to plot a leg.'));
      left.replaceChildren();
      rateHost.replaceChildren();
    }
    const c2 = s.nodes.find((n) => n.role === 'c2') ?? s.nodes[0];
    if (!s.nodes.some((n) => n.id === sel.moving)) sel.moving = uavs.find((n) => n.role === 'endpoint')?.id ?? uavs[0]?.id ?? '';
    if (!s.nodes.some((n) => n.id === sel.from)) sel.from = c2?.id ?? '';
    if (!s.nodes.some((n) => n.id === sel.to)) sel.to = s.nodes.filter((n) => n.kind !== 'uav' && n.id !== sel.from).at(-1)?.id ?? sel.from;
    const pick = (label: string, key: keyof typeof sel, nodes: typeof s.nodes) => {
      const el = h('select', { onchange: () => ((sel[key] = el.value), update(s, _a)) }, ...nodes.map((n) => h('option', { value: n.id }, n.name)));
      el.value = sel[key];
      return h('label', { class: 'inline' }, label, el);
    };
    if (uavs.length)
      controls.replaceChildren(
        pick('Move', 'moving', uavs),
        pick('from', 'from', s.nodes.filter((n) => n.id !== sel.moving)),
        pick('to', 'to', s.nodes.filter((n) => n.id !== sel.moving)),
        h('span', { class: 'muted' }, `at its height, straight leg. Lines: received power at the moving node from each other node (mean solid, 5th percentile dashed); planning rate of the weaker direction.`),
      );
    const id = ++seq;
    const from = s.nodes.find((n) => n.id === sel.from);
    const to = s.nodes.find((n) => n.id === sel.to);
    if (uavs.length && from && to)
      o.client
        .call('profile', { scenario: s, lib: { modes: o.lib.modes, numerology: o.lib.numerology }, movingId: sel.moving, start: from.position, end: to.position })
        .then((p) => id === seq && draw(s, p))
        .catch(() => undefined);
    drawEta(s);
  }

  function size(host: HTMLElement) {
    const r = host.getBoundingClientRect();
    return { width: Math.max(260, Math.floor(r.width)), height: Math.max(150, Math.floor(r.height) - 75) };
  }

  function draw(s: Scenario, p: scenario.RouteProfile) {
    prChart?.destroy();
    rtChart?.destroy();
    const x = p.alongM.map((m) => toRange(m));
    const col = (id: string) => {
      const n = s.nodes.find((y) => y.id === id)!;
      return colourFor(n, s.nodes.indexOf(n));
    };
    const nm = (id: string) => s.nodes.find((y) => y.id === id)?.name ?? id;
    const fin = (v: number) => (Number.isFinite(v) ? Math.max(v, -140) : null);
    const pr = new uPlot(
      {
        ...size(left),
        title: 'Received power at the moving node',
        scales: { x: { time: false } },
        axes: [{ label: `Along leg (${units.get().range})` }, { label: 'dBm', size: 50 }],
        series: [{}, ...p.series.flatMap((sr) => [{ label: `${nm(sr.nodeId)} mean`, stroke: col(sr.nodeId), width: 2 }, { label: `p5`, stroke: col(sr.nodeId), width: 1, dash: [5, 4] }])],
      },
      [x, ...p.series.flatMap((sr) => [sr.meanPrDbm.map(fin), sr.p5PrDbm.map(fin)])] as uPlot.AlignedData,
      left,
    );
    const rt = new uPlot(
      {
        ...size(rateHost),
        title: 'Planning rate (95 %), weaker direction',
        scales: { x: { time: false } },
        axes: [{ label: `Along leg (${units.get().range})` }, { label: units.get().rate, size: 50 }],
        series: [{}, ...p.series.map((sr) => ({ label: nm(sr.nodeId), stroke: col(sr.nodeId), width: 2, paths: uPlot.paths.stepped!({ align: 1 }) }))],
      },
      [x, ...p.series.map((sr) => sr.rate95Bps.map((v) => toRate(v)))] as uPlot.AlignedData,
      rateHost,
    );
    prChart = pr;
    rtChart = rt;
  }

  function drawEta(s: Scenario) {
    const c = scenario.etaCurve(s.mac, 40);
    etaChart?.destroy();
    etaChart = new uPlot(
      {
        ...size(right),
        title: 'Usable airtime s·η(N) (assumed MAC)',
        scales: { x: { time: false }, y: { range: [0, 1] } },
        axes: [{ label: 'Nodes in collision domain N' }, { label: 'Fraction of time', size: 50 }],
        series: [{}, { label: 's·η(N)', stroke: MODE_COLOURS[6], width: 2 }],
      },
      [c.n, c.usableAirtime],
      right,
    );
  }

  return { update };
}
