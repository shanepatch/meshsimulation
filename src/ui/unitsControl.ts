import { h } from './dom';
import { units, type AltUnit, type RangeUnit, type RateUnit, type SpeedUnit } from './units';

/** Global units selector (SPEC §9), remembered in localStorage. */
export function createUnitsControl(root: HTMLElement) {
  const u = units.get();
  const mk = <T extends string>(label: string, opts: T[], value: T, set: (v: T) => void) => {
    const sel = h('select', { 'aria-label': label, onchange: () => set(sel.value as T) }, ...opts.map((o) => h('option', { value: o }, o)));
    sel.value = value;
    return h('label', { class: 'unit-pick' }, h('span', {}, label), sel);
  };
  root.replaceChildren(
    mk<RangeUnit>('Range', ['km', 'NM'], u.range, (v) => units.set({ range: v })),
    mk<SpeedUnit>('Speed', ['m/s', 'kt', 'km/h'], u.speed, (v) => units.set({ speed: v })),
    mk<AltUnit>('Altitude', ['ft', 'm'], u.alt, (v) => units.set({ alt: v })),
    mk<RateUnit>('Data rate', ['kbit/s', 'Mbit/s'], u.rate, (v) => units.set({ rate: v })),
  );
}
