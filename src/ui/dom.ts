type Child = Node | string | null | undefined | false;
type Attrs = Record<string, string | number | boolean | undefined | EventListener>;

/** Tiny element builder. Keys starting with "on" add listeners; boolean true sets an empty attribute. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

let uid = 0;
export const nextId = (p = 'f') => `${p}${++uid}`;

/** Inputs re-sync from state on every change unless the user is editing them. */
export class Bindings {
  private syncers: (() => void)[] = [];
  add(fn: () => void): void {
    this.syncers.push(fn);
    fn();
  }
  clear(): void {
    this.syncers = [];
  }
  sync(): void {
    for (const fn of this.syncers) fn();
  }
}

export interface NumberFieldOpts {
  label: string;
  unit?: string;
  help?: string;
  get: () => number;
  set: (v: number) => void;
  /** Convert SI → display and back (milestone 3 units hook). */
  toDisplay?: (v: number) => number;
  fromDisplay?: (v: number) => number;
  step?: number;
  min?: number;
  max?: number;
  decimals?: number;
}

export function numberField(b: Bindings, o: NumberFieldOpts): HTMLElement {
  const id = nextId();
  const toD = o.toDisplay ?? ((v) => v);
  const fromD = o.fromDisplay ?? ((v) => v);
  const input = h('input', {
    id,
    type: 'number',
    inputmode: 'decimal',
    step: o.step ?? 'any',
    min: o.min,
    max: o.max,
    oninput: () => {
      const v = parseFloat(input.value);
      const ok = Number.isFinite(v) && (o.min === undefined || v >= o.min) && (o.max === undefined || v <= o.max);
      input.toggleAttribute('aria-invalid', !ok);
      if (ok) o.set(fromD(v));
    },
  });
  const sync = (force = false) => {
    if (force || document.activeElement !== input) {
      const v = toD(o.get());
      input.value = !Number.isFinite(v) ? '' : o.decimals === undefined ? String(+v.toFixed(6)) : v.toFixed(o.decimals);
      input.removeAttribute('aria-invalid');
    }
  };
  // Reformat (or revert an invalid entry) when the user leaves the field.
  input.addEventListener('blur', () => sync(true));
  b.add(sync);
  return h(
    'div',
    { class: 'field' },
    h('label', { for: id }, o.label, o.unit ? h('span', { class: 'unit' }, ` (${o.unit})`) : null),
    input,
    o.help ? h('small', { class: 'help' }, o.help) : null,
  );
}

export function selectField(
  b: Bindings,
  o: { label: string; options: { value: string; label: string }[]; get: () => string; set: (v: string) => void; help?: string },
): HTMLElement {
  const id = nextId();
  const sel = h(
    'select',
    { id, onchange: () => o.set(sel.value) },
    ...o.options.map((op) => h('option', { value: op.value }, op.label)),
  );
  b.add(() => {
    if (document.activeElement !== sel) sel.value = o.get();
  });
  return h(
    'div',
    { class: 'field' },
    h('label', { for: id }, o.label),
    sel,
    o.help ? h('small', { class: 'help' }, o.help) : null,
  );
}

export function textField(b: Bindings, o: { label: string; get: () => string; set: (v: string) => void }): HTMLElement {
  const id = nextId();
  const input = h('input', { id, type: 'text', oninput: () => o.set(input.value) });
  b.add(() => {
    if (document.activeElement !== input) input.value = o.get();
  });
  return h('div', { class: 'field' }, h('label', { for: id }, o.label), input);
}

export function rangeField(
  b: Bindings,
  o: { label: string; min: number; max: number; step: number; get: () => number; set: (v: number) => void; format: (v: number) => string; scale?: string },
): HTMLElement {
  const id = nextId();
  const out = h('output', { for: id });
  const input = h('input', {
    id,
    type: 'range',
    min: o.min,
    max: o.max,
    step: o.step,
    oninput: () => {
      o.set(parseFloat(input.value));
      out.textContent = o.format(parseFloat(input.value));
    },
  });
  b.add(() => {
    input.value = String(o.get());
    out.textContent = o.format(o.get());
  });
  return h(
    'div',
    { class: 'field' },
    h('label', { for: id }, o.label, ' ', out),
    input,
    o.scale ? h('small', { class: 'help scale' }, o.scale) : null,
  );
}

export function checkField(b: Bindings, o: { label: string; get: () => boolean; set: (v: boolean) => void }): HTMLElement {
  const id = nextId();
  const input = h('input', { id, type: 'checkbox', onchange: () => o.set(input.checked) });
  b.add(() => {
    input.checked = o.get();
  });
  return h('div', { class: 'field check' }, input, h('label', { for: id }, o.label));
}
