import uPlot from 'uplot';
import { mission, type scenario } from '../model';
import { C2_COLOUR, MODE_COLOURS, NOT_MET_FILL, SEQ_RAMP } from './colours';
import { h } from './dom';
import { hms, pct, times } from './format';
import type { ModelClient } from './modelClient';
import { altConv, rangeConv, toRate, units } from './units';

type Scenario = scenario.Scenario;
type Run = mission.MissionResult;

/**
 * Mission views (M6c–d): C2 margin and video against time with the phases, the link PHY mode against time,
 * and parameter sweeps. All numbers come from the worker's mission run or sweep; these views only draw.
 */

const size = (host: HTMLElement, minH = 150) => {
  const r = host.getBoundingClientRect();
  return { width: Math.max(260, Math.floor(r.width)), height: Math.max(minH, Math.floor(r.height) - 75) };
};
const fin = (v: number) => (Number.isFinite(v) ? v : null);

/** Shade steps where C2 is not met, mark phase boundaries and the current time. */
function timeHooks(run: Run, now: () => number | null): uPlot.Hooks.Arrays {
  return {
    drawClear: [
      (u) => {
        const ctx = u.ctx;
        const { top, height } = u.bbox;
        ctx.save();
        ctx.fillStyle = NOT_MET_FILL;
        const st = run.steps;
        for (let i = 0; i < st.length; i++) {
          if (st[i]!.c2Met) continue;
          const x0 = u.valToPos(st[i]!.tS / 3600, 'x', true);
          const x1 = u.valToPos((st[i + 1]?.tS ?? st[i]!.tS + run.summary.stepS) / 3600, 'x', true);
          ctx.fillRect(x0, top, Math.max(1, x1 - x0), height);
        }
        ctx.strokeStyle = '#8888';
        ctx.lineWidth = 1;
        for (const p of run.plan.phases.slice(1)) {
          const x = Math.round(u.valToPos(p.t0 / 3600, 'x', true)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(x, top);
          ctx.lineTo(x, top + height);
          ctx.stroke();
        }
        ctx.restore();
      },
    ],
    draw: [
      (u) => {
        const t = now();
        if (t === null) return;
        const ctx = u.ctx;
        const x = Math.round(u.valToPos(t / 3600, 'x', true)) + 0.5;
        ctx.save();
        ctx.strokeStyle = '#1b1b1b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, u.bbox.top);
        ctx.lineTo(x, u.bbox.top + u.bbox.height);
        ctx.stroke();
        ctx.restore();
      },
    ],
    ready: [
      (u) => {
        // Click to jump the time slider (and the map) to that moment.
        u.over.addEventListener('click', () => {
          const left = u.cursor.left;
          if (left === undefined || left < 0) return;
          clickTime?.(u.posToVal(left, 'x') * 3600);
        });
      },
    ],
  };
}
let clickTime: ((t: number) => void) | null = null;

export function createMissionPane(pane: HTMLElement, o: { onTime(t: number): void }) {
  clickTime = o.onTime;
  const note = h('p', { class: 'pane-note' });
  const c1 = h('div', { class: 'chart-host' });
  const c2 = h('div', { class: 'chart-host' });
  const table = h('div', { class: 'pane-events' });
  pane.replaceChildren(note, h('div', { class: 'grid3' }, c1, c2, table));
  let charts: uPlot[] = [];
  let run: Run | null = null;
  let now: number | null = null;
  let s: Scenario | null = null;

  function draw() {
    for (const c of charts) c.destroy();
    charts = [];
    if (!run || !s) {
      note.textContent = s?.mission ? 'Running the mission…' : 'No mission in this scenario: add one under Mission in the side panel.';
      table.replaceChildren();
      return;
    }
    const r = run;
    note.textContent = `Shaded: C2 requirement not met (margin, round trip, failsafe or no route). Thin lines: phase changes. Click a chart to move the time slider. ${r.summary.steps} steps of ${r.summary.stepS} s, seed ${r.seed}.`;
    const x = r.steps.map((st) => st.tS / 3600);
    const req = s.requirements.c2MarginFactor;
    const top = Math.max(10, 4 * req);
    const hooks = timeHooks(r, () => now);
    charts.push(
      new uPlot(
        {
          ...size(c1),
          title: 'C2 margin',
          scales: { x: { time: false }, y: { range: [0, top] } },
          axes: [{ label: 'Mission time (h)' }, { label: '×', size: 40 }],
          series: [
            { label: 't (h)', value: (_u, v) => (v === null ? '—' : hms(v * 3600)) },
            { label: 'C2 margin', stroke: C2_COLOUR, width: 2, value: (_u, v) => (v === null ? '—' : times(v)) },
            { label: `requirement ${req}×`, stroke: '#555', width: 1, dash: [6, 4], points: { show: false } },
          ],
          hooks,
        },
        [x, r.steps.map((st) => fin(st.c2Margin)), r.steps.map(() => req)] as uPlot.AlignedData,
        c1,
      ),
    );
    const videoIds = [...new Set(r.steps[0]?.flows.filter((f) => s!.flows.some((sf) => sf.id === f.id && s!.classes.find((c) => c.id === sf.classId)?.isVideo)).map((f) => f.id) ?? [])];
    charts.push(
      new uPlot(
        {
          ...size(c2),
          title: 'Video delivered',
          scales: { x: { time: false }, y: { range: (_u, _mn, mx) => [0, Math.max(mx, toRate(s!.requirements.videoMinBps) * 2)] } },
          axes: [{ label: 'Mission time (h)' }, { label: units.get().rate, size: 50 }],
          series: [
            { label: 't (h)', value: (_u, v) => (v === null ? '—' : hms(v * 3600)) },
            ...videoIds.map((id, i) => ({ label: id, stroke: MODE_COLOURS[6 - i] ?? MODE_COLOURS[6], width: 2, paths: uPlot.paths.stepped!({ align: 1 }) })),
            { label: 'minimum usable', stroke: '#555', width: 1, dash: [6, 4], points: { show: false } },
          ],
          hooks,
        },
        [
          x,
          ...videoIds.map((id) => r.steps.map((st) => toRate(st.flows.find((f) => f.id === id)?.deliveredBps ?? 0))),
          r.steps.map(() => toRate(s!.requirements.videoMinBps)),
        ] as uPlot.AlignedData,
        c2,
      ),
    );
    const e = r.summary.endurance;
    table.replaceChildren(
      h(
        'table',
        { class: 'events' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Phase'), h('th', {}, 'Start'), h('th', {}, 'Length'), h('th', {}, 'C2 met'), h('th', {}, 'Min margin'), h('th', {}, 'Video met'))),
        h(
          'tbody',
          {},
          ...r.summary.phases.map((p) =>
            h(
              'tr',
              { class: p.fractionC2Met < 1 ? 'critical' : '', onclick: () => o.onTime((p.t0 + p.t1) / 2), title: 'Show the middle of this phase' },
              h('td', {}, p.name),
              h('td', { class: 'num' }, hms(p.t0)),
              h('td', { class: 'num' }, hms(p.t1 - p.t0)),
              h('td', { class: 'num' }, p.steps ? pct(p.fractionC2Met, 1) : '—'),
              h('td', { class: 'num' }, p.steps ? times(p.minC2Margin) : '—'),
              h('td', { class: 'num' }, p.steps ? pct(p.fractionVideoMet, 1) : '—'),
            ),
          ),
        ),
      ),
      h(
        'p',
        { class: e.ok ? 'help' : 'flags' },
        e.ok
          ? `Endurance: ${hms(e.durationS)} of ${hms(e.usableEnduranceS)} usable, after a ${pct(s.mission!.landingReserveFraction)} landing reserve (published figures may be optimistic).`
          : e.messages.join('. '),
      ),
      h(
        'p',
        { class: 'help' },
        `LEO handover outages (assumed: Poisson, exponential durations): ${r.outages.length}, ${hms(r.outages.reduce((a, x) => a + (x.t1 - x.t0), 0))} in total.`,
      ),
    );
  }

  return {
    update(sc: Scenario, r: Run | null, t: number | null) {
      const changed = r !== run || sc !== s;
      s = sc;
      run = r;
      now = t;
      if (changed || !charts.length) draw();
      else for (const c of charts) c.redraw(false);
    },
    visible() {
      draw();
    },
  };
}

/** PHY mode at the 95 % planning rate against mission time, both directions of one link (M6c). */
export function linkModeChart(host: HTMLElement, r: Run, aId: string, bId: string, modes: readonly { id: string; label: string }[], name: (id: string) => string, now: number | null): uPlot | null {
  const idx = (id: string | null) => (id ? modes.findIndex((m) => m.id === id) + 1 : 0);
  const pick = (st: mission.MissionStep) => st.links.find((l) => (l.aId === aId && l.bId === bId) || (l.aId === bId && l.bId === aId));
  const dir = (st: mission.MissionStep, fwd: boolean) => {
    const l = pick(st);
    if (!l) return null;
    const ab = l.aId === aId;
    return idx(fwd === ab ? l.abMode95 : l.baMode95);
  };
  if (!r.steps.some((st) => pick(st))) return null;
  const labels = ['none', ...modes.map((m) => m.label)];
  return new uPlot(
    {
      ...size(host, 170),
      title: 'Mode at the 95 % planning rate against mission time',
      scales: { x: { time: false }, y: { range: [0, modes.length] } },
      axes: [{ label: 'Mission time (h)' }, { size: 110, splits: () => labels.map((_, i) => i), values: (_u, v) => v.map((i) => labels[i] ?? '') }],
      series: [
        { label: 't (h)', value: (_u, v) => (v === null ? '—' : hms(v * 3600)) },
        { label: `${name(aId)} → ${name(bId)}`, stroke: MODE_COLOURS[6], width: 2, paths: uPlot.paths.stepped!({ align: 1 }), value: (_u, v) => (v === null ? '—' : labels[v] ?? '') },
        { label: `${name(bId)} → ${name(aId)}`, stroke: MODE_COLOURS[1], width: 2, dash: [6, 3], paths: uPlot.paths.stepped!({ align: 1 }), value: (_u, v) => (v === null ? '—' : labels[v] ?? '') },
      ],
      hooks: timeHooks(r, () => now),
    },
    [r.steps.map((st) => st.tS / 3600), r.steps.map((st) => dir(st, true)), r.steps.map((st) => dir(st, false))] as uPlot.AlignedData,
    host,
  );
}

/** Sweep parameters offered in the UI, with display units (SI ↔ display only). */
interface ParamDef {
  key: string;
  label: string;
  unit: string;
  param: mission.SweepParam;
  conv: { toDisplay: (v: number) => number; fromDisplay: (v: number) => number };
  integer?: boolean;
  from: number;
  to: number;
}
function paramDefs(s: Scenario): ParamDef[] {
  const id = { toDisplay: (v: number) => v, fromDisplay: (v: number) => v };
  const mhz = { toDisplay: (v: number) => v / 1e6, fromDisplay: (v: number) => v * 1e6 };
  const out: ParamDef[] = [];
  const au = units.get().alt;
  if (s.mission) {
    out.push({ key: 'cruiseAlt', label: 'Logistics UAV cruise altitude', unit: au, param: { kind: 'cruiseAlt' }, conv: altConv(), from: 60, to: 600 });
    out.push({ key: 'hoverAlt', label: 'Delivery hover height', unit: au, param: { kind: 'hoverAlt' }, conv: altConv(), from: 15, to: 120 });
    out.push({ key: 'receiveDistance', label: 'Ship separation', unit: units.get().range, param: { kind: 'receiveDistance' }, conv: rangeConv(), from: 20e3, to: 150e3 });
  }
  for (const n of s.nodes)
    if (!s.mission || n.id !== s.mission.uavId)
      out.push({ key: `h:${n.id}`, label: `${n.name}: antenna height`, unit: au, param: { kind: 'nodeHeight', nodeId: n.id }, conv: altConv(), from: Math.max(1, n.antennaHeightM / 2), to: n.antennaHeightM * 2 });
  out.push({ key: 'seaState', label: 'Sea state (Douglas)', unit: '', param: { kind: 'seaState' }, conv: id, integer: true, from: 0, to: 6 });
  out.push({ key: 'kFactor', label: 'k-factor', unit: '', param: { kind: 'kFactor' }, conv: id, from: 1, to: 4 });
  out.push({ key: 'bandwidth', label: 'Channel bandwidth', unit: 'MHz', param: { kind: 'bandwidth' }, conv: mhz, from: 1.25e6, to: 20e6 });
  return out;
}

export function createSweepPane(pane: HTMLElement, o: { runner: ModelClient; store: { get(): Scenario }; lib: Pick<scenario.Library, 'modes' | 'numerology'> }) {
  const form = h('div', { class: 'sweep-form' });
  const out = h('div', { class: 'chart-host' });
  pane.replaceChildren(h('div', { class: 'sweep-grid' }, form, out));
  let result: mission.SweepResult | null = null;
  let chart: uPlot | null = null;
  let metric: mission.SweepMetric = 'fractionC2Met';
  let busy = false;
  const st = { x: 'cruiseAlt', xFrom: NaN, xTo: NaN, xN: 6, y: '', yFrom: NaN, yTo: NaN, yN: 4, step: mission.SWEEP_STEP_S };
  const status = h('p', { class: 'help' });

  function axisFields(which: 'x' | 'y', defs: ParamDef[]) {
    const key = which === 'x' ? 'x' : 'y';
    const sel = h('select', {}, ...(which === 'y' ? [h('option', { value: '' }, 'None (1-D sweep)')] : []), ...defs.map((d) => h('option', { value: d.key }, `${d.label}${d.unit ? ` (${d.unit})` : ''}`))) as HTMLSelectElement;
    sel.value = st[key];
    const d = defs.find((x) => x.key === st[key]);
    if (d && Number.isNaN(st[`${key}From`])) {
      st[`${key}From`] = d.from;
      st[`${key}To`] = d.to;
    }
    sel.addEventListener('change', () => {
      st[key] = sel.value;
      const nd = defs.find((x) => x.key === sel.value);
      if (nd) {
        st[`${key}From`] = nd.from;
        st[`${key}To`] = nd.to;
      }
      build();
    });
    const num = (k: 'From' | 'To' | 'N') => {
      const isN = k === 'N';
      const v = isN ? st[`${key}N`] : d ? +d.conv.toDisplay(st[`${key}${k}`]).toPrecision(6) : NaN;
      const inp = h('input', { type: 'number', step: 'any', value: Number.isFinite(v) ? v : '', 'aria-label': `${which} ${k}` }) as HTMLInputElement;
      inp.addEventListener('change', () => {
        const x = Number(inp.value);
        if (!Number.isFinite(x)) return;
        if (isN) st[`${key}N`] = Math.max(1, Math.min(25, Math.round(x)));
        else if (d) st[`${key}${k}`] = d.conv.fromDisplay(x);
      });
      return h('label', {}, k === 'N' ? 'Points' : k === 'From' ? 'From' : 'To', inp);
    };
    const head: HTMLElement = h('label', {}, which === 'x' ? 'Sweep (x)' : 'Second input (y)', sel);
    return d ? [head, h('div', { class: 'row3' }, num('From'), num('To'), num('N'))] : [head];
  }

  function build() {
    const s = o.store.get();
    if (!s.mission) {
      form.replaceChildren(h('p', { class: 'muted' }, 'Sweeps run the mission for each value: add a mission first (side panel, Mission).'));
      return;
    }
    const defs = paramDefs(s);
    if (!defs.some((d) => d.key === st.x)) st.x = defs[0]!.key;
    if (st.y && !defs.some((d) => d.key === st.y)) st.y = '';
    const met = h('select', {}, ...Object.entries(mission.SWEEP_METRICS).map(([k, m]) => h('option', { value: k }, m.label))) as HTMLSelectElement;
    met.value = metric;
    met.addEventListener('change', () => {
      metric = met.value as mission.SweepMetric;
      show();
    });
    const step = h('input', { type: 'number', min: 1, step: 1, value: st.step }) as HTMLInputElement;
    step.addEventListener('change', () => (st.step = Math.max(1, Number(step.value) || mission.SWEEP_STEP_S)));
    const go = h('button', { type: 'button', class: 'btn', onclick: () => (busy ? stop() : start()) }, busy ? 'Stop' : 'Run sweep');
    form.replaceChildren(
      ...axisFields('x', defs),
      ...axisFields('y', defs),
      h('div', { class: 'row3' }, h('label', {}, 'Time step (s)', step), h('label', { style: 'grid-column: span 2' }, 'Show', met)),
      go,
      status,
      h('p', { class: 'help' }, `Each cell is a full mission run with the scenario's seed (${s.seed ?? 1}); sweeps use a coarser step than the single run (default ${mission.SWEEP_STEP_S} s, assumed adequate: check a cell against the full run).`),
    );
  }

  function stop() {
    o.runner.stop();
  }

  function start() {
    const s = o.store.get();
    const defs = paramDefs(s);
    const dx = defs.find((d) => d.key === st.x);
    const dy = defs.find((d) => d.key === st.y);
    if (!dx) return;
    const x = { param: dx.param, values: mission.sweepValues(st.xFrom, st.xTo, st.xN, dx.integer) };
    const y = dy ? { param: dy.param, values: mission.sweepValues(st.yFrom, st.yTo, st.yN, dy.integer) } : null;
    busy = true;
    build();
    const t0 = performance.now();
    status.textContent = 'Starting…';
    o.runner
      .call('sweep', { scenario: s, lib: o.lib, x, y, stepS: st.step }, (f) => {
        const el = (performance.now() - t0) / 1000;
        status.textContent = `${pct(f)} done${f > 0.02 ? `, about ${Math.round((el / f) * (1 - f))} s left` : ''}`;
      })
      .then((r) => {
        result = r;
        status.textContent = `Done: ${r.cells.length} runs in ${(r.elapsedMs / 1000).toFixed(1)} s.${r.cells.some((c) => c.error) ? ` ${r.cells.filter((c) => c.error).length} failed: ${r.cells.find((c) => c.error)!.error}` : ''}`;
        show();
      })
      .catch((e: Error) => (status.textContent = e.message === 'Stopped' ? 'Stopped.' : `Failed: ${e.message}`))
      .finally(() => {
        busy = false;
        build();
      });
  }

  function show() {
    chart?.destroy();
    chart = null;
    out.replaceChildren();
    if (!result) return;
    const s = o.store.get();
    const defs = paramDefs(s);
    const label = (p: mission.SweepParam) => defs.find((d) => JSON.stringify(d.param) === JSON.stringify(p));
    const dx = label(result.x.param);
    const m = mission.SWEEP_METRICS[metric];
    const fmt = (v: number) => (metric === 'minC2Margin' ? times(v) : pct(v, 1));
    const xd = (v: number) => (dx ? +dx.conv.toDisplay(v).toPrecision(4) : v);
    if (!result.y) {
      chart = new uPlot(
        {
          ...size(out),
          title: m.label,
          scales: { x: { time: false }, y: metric === 'minC2Margin' ? {} : { range: [0, 1] } },
          axes: [{ label: dx ? `${dx.label}${dx.unit ? ` (${dx.unit})` : ''}` : 'x' }, { size: 70, values: (_u, v) => v.map((x) => fmt(x)) }],
          series: [{}, { label: m.label, stroke: C2_COLOUR, width: 2, points: { size: 8 }, value: (_u, v) => (v === null ? '—' : fmt(v)) }],
        },
        [result.cells.map((c) => xd(c.x)), result.cells.map((c) => fin(m.get(c.summary)))] as uPlot.AlignedData,
        out,
      );
      return;
    }
    // 2-D heatmap: one cell per run, colour = metric (one-hue ramp), value written in the cell.
    const dy = label(result.y.param);
    const xs = result.x.values;
    const ys = result.y.values;
    const vals = result.cells.map((c) => m.get(c.summary));
    const finite = vals.filter((v) => Number.isFinite(v));
    const hi = metric === 'minC2Margin' ? Math.max(1, ...finite) : 1;
    const { width, height } = size(out, 180);
    const cv = h('canvas', { class: 'sweep-canvas', width: width * devicePixelRatio, height: (height + 40) * devicePixelRatio, style: `width:${width}px;height:${height + 40}px` }) as HTMLCanvasElement;
    const ctx = cv.getContext('2d')!;
    ctx.scale(devicePixelRatio, devicePixelRatio);
    const L = 70;
    const B = 44;
    const T = 22;
    const cw = (width - L - 10) / xs.length;
    const ch = (height + 40 - B - T) / ys.length;
    const ink = getComputedStyle(document.body).color;
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillStyle = ink;
    ctx.fillText(m.label, L, 14);
    result.cells.forEach((c, i) => {
      const xi = xs.indexOf(c.x);
      const yi = ys.indexOf(c.y!);
      const v = vals[i]!;
      const k = v === Infinity ? SEQ_RAMP.length - 1 : Number.isFinite(v) ? Math.min(SEQ_RAMP.length - 1, Math.floor((Math.max(0, v) / hi) * SEQ_RAMP.length)) : -1;
      const x0 = L + xi * cw;
      const y0 = T + (ys.length - 1 - yi) * ch;
      ctx.fillStyle = k < 0 ? '#bbb' : SEQ_RAMP[k]!;
      ctx.fillRect(x0 + 1, y0 + 1, cw - 2, ch - 2);
      ctx.fillStyle = k >= 4 ? '#fff' : '#1b1b1b';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(c.error ? 'error' : Number.isFinite(v) || v === Infinity ? fmt(v) : '—', x0 + cw / 2, y0 + ch / 2);
    });
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    xs.forEach((x, i) => ctx.fillText(String(xd(x)), L + (i + 0.5) * cw, T + ys.length * ch + 4));
    ctx.fillText(dx ? `${dx.label}${dx.unit ? ` (${dx.unit})` : ''}` : '', L + (xs.length * cw) / 2, T + ys.length * ch + 22);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ys.forEach((y, i) => ctx.fillText(String(dy ? +dy.conv.toDisplay(y).toPrecision(4) : y), L - 6, T + (ys.length - 1 - i + 0.5) * ch));
    cv.title = dy ? `y: ${dy.label}${dy.unit ? ` (${dy.unit})` : ''}` : '';
    cv.addEventListener('mousemove', (e) => {
      const r = cv.getBoundingClientRect();
      const xi = Math.floor((e.clientX - r.left - L) / cw);
      const yi = ys.length - 1 - Math.floor((e.clientY - r.top - T) / ch);
      const c = result!.cells.find((q) => q.x === xs[xi] && q.y === ys[yi]);
      cv.title = c?.summary
        ? `${dx?.label ?? 'x'} ${xd(c.x)}, ${dy?.label ?? 'y'} ${dy ? +dy.conv.toDisplay(c.y!).toPrecision(4) : c.y}\nC2 met ${pct(c.summary.fractionC2Met, 1)} · min margin ${times(c.summary.minC2Margin)} · video met ${pct(c.summary.fractionVideoMet, 1)} · C2 via satellite ${hms(c.summary.c2OnBackhaulS)}`
        : c?.error ?? '';
    });
    out.replaceChildren(cv, h('p', { class: 'help' }, `Y axis: ${dy ? `${dy.label}${dy.unit ? ` (${dy.unit})` : ''}` : ''}. Colour: ${metric === 'minC2Margin' ? `0 to ${times(hi)}` : '0 to 100 %'}, darker is higher. Hover a cell for all metrics.`));
  }

  return {
    visible() {
      build();
      show();
    },
  };
}
