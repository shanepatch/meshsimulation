import './style.css';
import { mission, scenario } from './model';
import { loadLibrary, loadStored, store as persist } from './state/presets';
import { Store } from './state/store';
import { h } from './ui/dom';
import { createMap } from './ui/map';
import { createModelClient } from './ui/modelClient';
import { createPanels } from './ui/panels';
import { createBottom, type BottomApi } from './ui/bottom';
import { createUnitsControl } from './ui/unitsControl';
import { units } from './ui/units';
import { ms, rate, times } from './ui/format';
import { createTimeline } from './ui/timeline';

/** App entry. The UI never does maths: analyses run in the model worker. */
async function main() {
  const $ = (id: string) => document.getElementById(id)!;
  let store!: Store;
  let bottom: BottomApi | null = null;
  const map = createMap($('map'), {
    onSelectLink: (aId, bId) => bottom?.showLink(aId, bId),
    onNodeMoved: (id, lat, lon) => store.update((s) => void (s.nodes.find((n) => n.id === id)!.position = { lat, lon }), { delay: 0 }),
    onSelectNode: (id) => {
      const el = document.querySelector<HTMLDetailsElement>(`details[data-node="${CSS.escape(id)}"]`);
      if (el) {
        el.open = true;
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
  });
  createUnitsControl($('units'));
  $('version').textContent = `v${__APP_VERSION__}${__PUBLIC_BUILD__ ? ' · public build: preset positions rounded, names hidden' : ''}`;
  const tile = (label: string, value: string, cls = '', sub?: string) =>
    h('div', { class: `tile ${cls}` }, h('div', { class: 'tile-label' }, label), h('div', { class: 'tile-value' }, value), sub ? h('div', { class: 'tile-sub' }, sub) : null);

  const { lib } = await loadLibrary();
  const defaults = () => scenario.referenceMission(lib);
  store = new Store(loadStored() ?? defaults());
  const client = createModelClient();
  // Mission runs and sweeps: a second worker, so stopping one (terminate) leaves the live analysis alone.
  const runner = createModelClient();
  const libLite = { modes: lib.modes, numerology: lib.numerology };
  let run: mission.MissionResult | null = null;
  const panels = createPanels($('inputs'), {
    store,
    lib,
    mapCentre: () => {
      const c = map.map.getCenter();
      return { lat: c.lat, lon: c.lng };
    },
    onSelectNode: (id) => {
      const n = store.get().nodes.find((x) => x.id === id);
      if (n) map.map.panTo([n.position.lat, n.position.lon]);
    },
  });

  const timeline = createTimeline($('timeline'), {
    onTime: () => compute(),
    onStop: () => runner.stop(),
    onRun: () => runNow(),
  });
  bottom = createBottom($('bottom'), { store, client, runner, lib, onHighlight: (id) => map.highlight(id), onTime: (t) => timeline.setTime(t) });

  // Latest-wins analysis: a newer edit supersedes a result still in flight.
  let seq = 0;
  let last: scenario.ScenarioAnalysis | null = null;
  const render = (m: mission.MomentAnalysis) => {
    const a = m.analysis;
    last = a;
    timeline.setMoment(m);
    map.render(m.scenario, a, lib.modes);
    bottom!.update(m.scenario, a, m.timeS);
    const al = a.allocation;
    const c2 = al.flows.filter((f) => f.flow.isC2);
    const video = al.flows.filter((f) => f.flow.isVideo);
    $('summary').replaceChildren(
      ...(run && !run.stopped
        ? [tile('Mission C2 met', `${(run.summary.fractionC2Met * 100).toFixed(1)} %`, run.summary.fractionC2Met >= 1 ? 'ok' : 'warn', `min margin ${times(run.summary.minC2Margin)}`)]
        : []),
      tile(m.timeS !== null ? 'C2 margin now' : 'C2 margin', times(al.c2Margin), al.c2Margin >= store.get().requirements.c2MarginFactor ? 'ok' : 'warn', a.ideal ? `ideal ${times(a.ideal.c2Margin)}` : undefined),
      ...c2.map((f) => tile(`${f.flow.id}`, rate(f.deliveredBps), f.demandMet ? 'ok' : 'warn', !f.route ? 'no route' : `${f.viaBackhaul ? 'via satellite' : `${f.hops} mesh hop${f.hops === 1 ? '' : 's'}`} · ${ms(f.latencyS)}`)),
      ...video.map((f) => tile(`${f.flow.id}`, rate(f.deliveredBps), f.deliveredBps >= store.get().requirements.videoMinBps ? 'ok' : 'warn', `of ${rate(f.flow.demandBps)}${f.viaBackhaul ? ' via satellite' : ''}`)),
      tile('Flags', String(a.flags.length), a.flags.length ? 'flag' : 'ok', a.flags[0]?.message),
    );
  };
  const compute = () => {
    const id = ++seq;
    const s = store.get();
    client
      .call('analyse', { scenario: s, lib: libLite, ...(timeline.time !== undefined ? { timeS: timeline.time } : {}) })
      .then((a) => id === seq && render(a))
      .catch((e: Error) => id === seq && $('summary').replaceChildren(tile('Analysis', `failed: ${e.message}`, 'warn')));
  };
  // Mission run (M6): after edits settle, re-run the whole mission in the runner worker (latest wins).
  let runSeq = 0;
  const runNow = () => {
    const s = store.get();
    const id = ++runSeq;
    if (runner.busy) runner.stop();
    if (!s.mission) {
      run = null;
      timeline.setRun(null);
      timeline.setProgress(null);
      map.setMission(null, new Set());
      bottom!.setMission(null);
      return;
    }
    timeline.setProgress(0);
    runner
      .call('run', { scenario: s, lib: libLite }, (f) => id === runSeq && timeline.setProgress(f))
      .then((r) => {
        if (id !== runSeq) return;
        run = r;
        timeline.setRun(r);
        timeline.setProgress(null);
        const moving = new Set([s.mission!.uavId, ...s.nodes.filter((n) => (n.velocity?.speedMps ?? 0) > 0).map((n) => n.id)]);
        map.setMission(r.plan.track.points, moving);
        bottom!.setMission(r);
        compute();
      })
      .catch((e: Error) => {
        if (id !== runSeq) return;
        timeline.setProgress(null);
        if (e.message !== 'Stopped') $('summary').append(tile('Mission run', `failed: ${e.message}`, 'warn'));
      });
  };
  let timer: number | undefined;
  let runTimer: number | undefined;
  store.subscribe((s, o) => {
    persist(s);
    if (o.rebuild) panels.rebuild();
    else panels.sync();
    clearTimeout(timer);
    timer = window.setTimeout(compute, o.delay);
    clearTimeout(runTimer);
    runTimer = window.setTimeout(runNow, Math.max(600, o.delay));
  });
  units.onChange(() => {
    panels.rebuild();
    if (last) compute();
    timeline.setRun(run);
  });

  $('reset').addEventListener('click', () => {
    if (!confirm('Discard the current scenario and restore the reference mission?')) return;
    store.replace(defaults());
    setTimeout(() => map.fit(), 300);
  });

  panels.rebuild();
  compute();
  runNow();

  const dlg = $('first-run') as HTMLDialogElement;
  const ACK = 'meshsim.disclaimerAck';
  let acked = false;
  try {
    acked = localStorage.getItem(ACK) === '1';
  } catch {
    /* no storage: show every time */
  }
  if (!acked && typeof dlg.showModal === 'function') {
    dlg.addEventListener('close', () => {
      try {
        localStorage.setItem(ACK, '1');
      } catch {
        /* ignore */
      }
    });
    dlg.showModal();
  }
}

main().catch((e: Error) => {
  document.getElementById('summary')!.textContent = `Failed to start: ${e.message}`;
});
