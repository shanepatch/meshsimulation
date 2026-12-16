import './style.css';
import { scenario } from './model';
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
  const defaults = () => scenario.referenceScenario(lib);
  store = new Store(loadStored() ?? defaults());
  const client = createModelClient();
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

  bottom = createBottom($('bottom'), { store, client, lib, onHighlight: (id) => map.highlight(id) });

  // Latest-wins analysis: a newer edit supersedes a result still in flight.
  let seq = 0;
  let last: scenario.ScenarioAnalysis | null = null;
  const render = (a: scenario.ScenarioAnalysis) => {
    last = a;
    map.render(store.get(), a, lib.modes);
    bottom!.update(store.get(), a);
    const al = a.allocation;
    const c2 = al.flows.filter((f) => f.flow.isC2);
    const video = al.flows.filter((f) => f.flow.isVideo);
    $('summary').replaceChildren(
      tile('C2 margin', times(al.c2Margin), al.c2Margin >= store.get().requirements.c2MarginFactor ? 'ok' : 'warn', a.ideal ? `ideal ${times(a.ideal.c2Margin)}` : undefined),
      ...c2.map((f) => tile(`${f.flow.id}`, rate(f.deliveredBps), f.demandMet ? 'ok' : 'warn', !f.route ? 'no route' : `${f.viaBackhaul ? 'via satellite' : `${f.hops} mesh hop${f.hops === 1 ? '' : 's'}`} · ${ms(f.latencyS)}`)),
      ...video.map((f) => tile(`${f.flow.id}`, rate(f.deliveredBps), f.deliveredBps >= store.get().requirements.videoMinBps ? 'ok' : 'warn', `of ${rate(f.flow.demandBps)}${f.viaBackhaul ? ' via satellite' : ''}`)),
      tile('Flags', String(a.flags.length), a.flags.length ? 'flag' : 'ok', a.flags[0]?.message),
    );
  };
  const compute = () => {
    const id = ++seq;
    const s = store.get();
    client
      .call('analyse', { scenario: s, lib: { modes: lib.modes, numerology: lib.numerology } })
      .then((a) => id === seq && render(a))
      .catch((e: Error) => id === seq && $('summary').replaceChildren(tile('Analysis', `failed: ${e.message}`, 'warn')));
  };
  let timer: number | undefined;
  store.subscribe((s, o) => {
    persist(s);
    if (o.rebuild) panels.rebuild();
    else panels.sync();
    clearTimeout(timer);
    timer = window.setTimeout(compute, o.delay);
  });
  units.onChange(() => {
    panels.rebuild();
    if (last) render(last);
  });

  $('reset').addEventListener('click', () => {
    if (!confirm('Discard the current scenario and restore the reference mission?')) return;
    store.replace(defaults());
    setTimeout(() => map.fit(), 300);
  });

  panels.rebuild();
  compute();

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
