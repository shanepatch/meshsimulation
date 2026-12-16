import './style.css';
import { h } from './ui/dom';
import { createMap } from './ui/map';
import { createModelClient } from './ui/modelClient';
import { createUnitsControl } from './ui/unitsControl';
import { times } from './ui/format';

/** App entry (M5a shell). The UI never does maths: analyses run in the model worker. */
function main() {
  const $ = (id: string) => document.getElementById(id)!;
  createMap($('map'));
  createUnitsControl($('units'));
  $('version').textContent = `v${__APP_VERSION__}${__PUBLIC_BUILD__ ? ' · public build: preset positions rounded, names hidden' : ''}`;

  // Worker and bundled LP solver check, shown as a status tile until the results panels arrive.
  const tile = (label: string, value: string, cls = '') =>
    h('div', { class: `tile ${cls}` }, h('div', { class: 'tile-label' }, label), h('div', { class: 'tile-value' }, value));
  $('summary').replaceChildren(tile('Model worker', 'starting…'));
  createModelClient()
    .call('selfTest')
    .then((r) => $('summary').replaceChildren(tile('Model worker', `ready · LP check ${times(r.idealC2Margin, 3)} in ${Math.round(r.ms)} ms`, 'ok')))
    .catch((e: Error) => $('summary').replaceChildren(tile('Model worker', `failed: ${e.message}`, 'warn')));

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

main();
