import { scenario, sea } from '../model';
import type { Store } from '../state/store';
import { colourFor } from './colours';
import { Bindings, checkField, h, numberField, selectField, textField } from './dom';
import { altConv, rangeConv, rateConv, speedConv, units } from './units';

type Scenario = scenario.Scenario;
type ScenarioNode = scenario.ScenarioNode;

/**
 * Input panels (SPEC §9): environment, nodes, traffic, requirements, satellite and MAC. Every edit goes to
 * the store; the worker recomputes. Values from presets labelled assumed are marked in the section titles.
 */
export interface PanelsApi {
  rebuild(): void;
  sync(): void;
}

const KIND_LABEL: Record<string, string> = { ground: 'Ground station', ship: 'Ship', usv: 'USV', uav: 'UAV' };
const ROLE_LABEL: Record<string, string> = { c2: 'Controlling station (C2 source)', relay: 'Relay', endpoint: 'Endpoint' };
const BANDWIDTHS = [1.25e6, 2.5e6, 5e6, 10e6, 20e6];
const POLICY_LABEL: Record<string, string> = {
  meshPreferred: 'Mesh preferred (satellite when the mesh fails the requirement)',
  satPreferred: 'Satellite preferred',
  both: 'Both (redundant C2)',
};

export function createPanels(root: HTMLElement, o: { store: Store; lib: scenario.Library; mapCentre: () => { lat: number; lon: number }; onSelectNode?: (id: string) => void }): PanelsApi {
  const { store, lib } = o;
  const b = new Bindings();
  const up = (fn: (s: Scenario) => void, rebuild = false) => store.update(fn, { rebuild });
  const node = (id: string) => store.get().nodes.find((n) => n.id === id);
  const assumed = h('span', { class: 'tag-assumed', title: 'Values from presets labelled assumed (SPEC §6.4, §13)' }, 'assumed');
  const section = (title: string, ...extra: (Node | string)[]) => h('h2', { class: 'section' }, title, ...extra);

  function environment(): HTMLElement {
    const s = () => store.get();
    return h(
      'details',
      { class: 'panel', open: true },
      h('summary', {}, 'Environment and radio'),
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'Frequency', unit: 'MHz', get: () => s().env.freqHz / 1e6, set: (v) => up((x) => void (x.env.freqHz = v * 1e6)), min: 100, max: 6000 }),
        selectField(b, {
          label: 'Channel bandwidth',
          options: BANDWIDTHS.map((w) => ({ value: String(w), label: `${w / 1e6} MHz` })),
          get: () => String(s().env.bandwidthHz),
          set: (v) => up((x) => void (x.env.bandwidthHz = Number(v))),
        }),
      ),
      h(
        'div',
        { class: 'row2' },
        selectField(b, {
          label: 'Sea state (Douglas)',
          options: sea.SEA_STATE_TABLE.map((r) => ({ value: String(r.state), label: `${r.state} ${r.name}` })),
          get: () => String(s().env.seaState),
          set: (v) => up((x) => void (x.env.seaState = Number(v) as Scenario['env']['seaState'])),
          help: 'Sets roughness, USV heave and wave blockage (assumed table, SPEC §4.2)',
        }),
        numberField(b, { label: 'k-factor', get: () => s().env.kFactor, set: (v) => up((x) => void (x.env.kFactor = v)), min: 0.5, max: 10, decimals: 3 }),
      ),
      h(
        'div',
        { class: 'row2' },
        selectField(b, {
          label: 'Polarisation',
          options: [
            { value: 'V', label: 'Vertical' },
            { value: 'H', label: 'Horizontal' },
          ],
          get: () => s().env.pol,
          set: (v) => up((x) => void (x.env.pol = v as 'V' | 'H')),
        }),
        numberField(b, { label: 'Mode margin', unit: 'dB', get: () => s().phy.marginDb, set: (v) => up((x) => void (x.phy.marginDb = v)), min: 0, max: 10 }),
      ),
      numberField(b, {
        label: 'MIMO combining gain',
        unit: 'dB',
        get: () => s().phy.mimoGainDb,
        set: (v) => up((x) => void (x.phy.mimoGainDb = v)),
        min: 0,
        max: 6,
        help: 'Assumed; two antenna heights use MRC instead (SPEC §4.6)',
      }),
    );
  }

  function nodePanel(n: ScenarioNode, i: number): HTMLElement {
    const id = n.id;
    const get = () => node(id)!;
    const set = (fn: (x: ScenarioNode) => void, rebuild = false) => up((s) => fn(s.nodes.find((x) => x.id === id)!), rebuild);
    const radioSel = selectField(b, {
      label: 'Radio',
      options: [...lib.radios.map((r) => ({ value: r.id, label: r.name })), { value: 'custom', label: 'Custom' }],
      get: () => get().radioId,
      set: (v) =>
        set((x) => {
          x.radioId = v;
          const r = lib.radios.find((y) => y.id === v);
          if (r) x.radio = { txDbmPerChain: r.txDbmPerChain, chains: r.chains, noiseFigureDb: r.noiseFigureDb };
        }),
    });
    const antSel = selectField(b, {
      label: 'Antenna',
      options: [...lib.antennas.map((a) => ({ value: a.id, label: a.name })), { value: 'custom', label: 'Custom' }],
      get: () => get().antennaId,
      set: (v) =>
        set((x) => {
          x.antennaId = v;
          const a = lib.antennas.find((y) => y.id === v);
          if (a) {
            const { id: _i, name: _n, ...p } = a;
            x.antenna = { ...p, feederLossDb: x.antenna.feederLossDb, ...(a.type === 'directional' ? { boresight: x.antenna.boresight ?? { trackPeer: true } } : {}) };
          }
        }, true),
    });
    const ac = altConv();
    const fields: (HTMLElement | null)[] = [
      textField(b, { label: 'Name', get: () => get().name, set: (v) => set((x) => void (x.name = v)) }),
      selectField(b, {
        label: 'Role',
        options: Object.entries(ROLE_LABEL).map(([value, label]) => ({ value, label })),
        get: () => get().role,
        set: (v) => set((x) => void (x.role = v as ScenarioNode['role'])),
      }),
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'Latitude', unit: '°', get: () => get().position.lat, set: (v) => set((x) => void (x.position = { ...x.position, lat: v })), min: -90, max: 90, decimals: 5 }),
        numberField(b, { label: 'Longitude', unit: '°', get: () => get().position.lon, set: (v) => set((x) => void (x.position = { ...x.position, lon: v })), min: -180, max: 180, decimals: 5 }),
      ),
      h(
        'div',
        { class: 'row2' },
        numberField(b, {
          label: n.kind === 'uav' || n.kind === 'ground' ? 'Antenna height AMSL' : 'Antenna above waterline',
          unit: units.get().alt,
          get: () => get().antennaHeightM,
          set: (v) => set((x) => void (x.antennaHeightM = v)),
          ...ac,
          min: 0,
          decimals: 1,
        }),
        numberField(b, { label: 'Heading', unit: '°T', get: () => get().headingDeg, set: (v) => set((x) => void (x.headingDeg = v)), min: 0, max: 360 }),
      ),
      n.kind === 'ship' || n.kind === 'usv'
        ? h(
            'div',
            { class: 'row2' },
            numberField(b, {
              label: 'Speed',
              unit: units.get().speed,
              get: () => get().velocity?.speedMps ?? 0,
              set: (v) => set((x) => void (v > 0 ? (x.velocity = { courseDeg: x.velocity?.courseDeg ?? x.headingDeg, speedMps: v }) : delete x.velocity)),
              ...speedConv(),
              min: 0,
              decimals: 1,
              help: 'Steady course in mission runs; position above is at mission start',
            }),
            numberField(b, { label: 'Course', unit: '°T', get: () => get().velocity?.courseDeg ?? get().headingDeg, set: (v) => set((x) => void (x.velocity = { speedMps: x.velocity?.speedMps ?? 0, courseDeg: v })), min: 0, max: 360 }),
          )
        : null,
      n.kind === 'uav'
        ? numberField(b, { label: 'Altitude hold σ', unit: 'm', get: () => get().heightSigmaM, set: (v) => set((x) => void (x.heightSigmaM = v)), min: 0, max: 50, help: 'Assumed 5 m (SPEC §4.3)' })
        : null,
      n.kind === 'usv' ? h('p', { class: 'help' }, 'Heave σ follows the sea state (0.25·Hs, SPEC §4.3).') : null,
      numberField(b, {
        label: 'Second antenna below by',
        unit: 'm',
        get: () => get().diversitySpacingM,
        set: (v) => set((x) => void (x.diversitySpacingM = v)),
        min: 0,
        max: 50,
        help: '0 = one antenna height. Two heights combine by MRC (SPEC §4.6).',
      }),
      radioSel,
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'Tx power per chain', unit: 'dBm', get: () => get().radio.txDbmPerChain, set: (v) => set((x) => ((x.radio = { ...x.radio, txDbmPerChain: v }), (x.radioId = 'custom'))) }),
        numberField(b, { label: 'Noise figure', unit: 'dB', get: () => get().radio.noiseFigureDb, set: (v) => set((x) => ((x.radio = { ...x.radio, noiseFigureDb: v }), (x.radioId = 'custom'))), help: 'Derived ≈ 7 dB, to confirm with DTC' }),
      ),
      antSel,
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'Antenna gain', unit: 'dBi', get: () => get().antenna.peakGainDbi, set: (v) => set((x) => ((x.antenna = { ...x.antenna, peakGainDbi: v }), (x.antennaId = 'custom'))) }),
        numberField(b, { label: 'Feeder loss', unit: 'dB', get: () => get().antenna.feederLossDb, set: (v) => set((x) => void (x.antenna = { ...x.antenna, feederLossDb: v })), min: 0 }),
      ),
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'Other losses', unit: 'dB', get: () => get().extraLossDb, set: (v) => set((x) => void (x.extraLossDb = v)), min: 0, help: n.kind === 'uav' ? 'Airframe' : undefined }),
        numberField(b, { label: 'Interference rise', unit: 'dB', get: () => get().interferenceRiseDb, set: (v) => set((x) => void (x.interferenceRiseDb = v)), min: 0 }),
      ),
      selectField(b, {
        label: 'Satellite / internet',
        options: [{ value: '', label: 'None' }, ...store.get().satellite.services.map((s) => ({ value: s.id, label: s.label }))],
        get: () => get().sat?.serviceId ?? '',
        set: (v) =>
          set((x) => {
            if (!v) delete x.sat;
            else x.sat = { ...(x.sat ?? {}), serviceId: v };
          }, true),
      }),
      n.kind === 'uav' && n.sat
        ? numberField(b, {
            label: 'Bank angle (satellite masking)',
            unit: '°',
            get: () => get().sat?.bankDeg ?? 0,
            set: (v) => set((x) => void (x.sat = { ...x.sat!, bankDeg: v })),
            min: -90,
            max: 90,
            help: '+ = right wing down. Masked when the satellite falls below the antenna plane.',
          })
        : null,
      h(
        'div',
        { class: 'node-actions' },
        h('button', { type: 'button', class: 'btn-quiet', onclick: () => o.onSelectNode?.(id) }, 'Show on map'),
        h(
          'button',
          {
            type: 'button',
            class: 'btn-quiet',
            onclick: () =>
              up((s) => {
                const src = s.nodes.find((x) => x.id === id)!;
                const copy: ScenarioNode = structuredClone(src);
                copy.id = uniqueId(s, src.kind);
                copy.name = `${src.name} (copy)`;
                copy.role = src.role === 'c2' ? 'relay' : src.role;
                copy.position = { lat: src.position.lat, lon: src.position.lon + 0.05 };
                s.nodes.push(copy);
              }, true),
          },
          'Duplicate',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'btn-quiet danger',
            onclick: () => {
              if (!confirm(`Delete ${get().name}? Flows to and from it are removed too.`)) return;
              up((s) => {
                s.nodes = s.nodes.filter((x) => x.id !== id);
                s.flows = s.flows.filter((f) => f.src !== id && f.dst !== id);
              }, true);
            },
          },
          'Delete',
        ),
      ),
    ];
    return h(
      'details',
      { class: 'panel node', style: `--node:${colourFor(n, i)}`, 'data-node': id },
      h('summary', {}, h('span', { class: 'swatch' }), n.name, h('span', { class: 'role-tag' }, `${KIND_LABEL[n.kind]}${n.role === 'c2' ? ' · C2' : ''}`)),
      ...fields,
    );
  }

  function addNode(): HTMLElement {
    const sel = h('select', { 'aria-label': 'Platform preset' }, ...lib.platforms.map((p) => h('option', { value: p.id }, p.name)));
    return h(
      'div',
      { class: 'add-row' },
      sel,
      h(
        'button',
        {
          type: 'button',
          class: 'btn-quiet',
          onclick: () => {
            const p = lib.platforms.find((x) => x.id === sel.value)!;
            up((s) => {
              const n = scenario.nodeFromPlatform(lib, p.id, {
                id: uniqueId(s, p.kind),
                name: p.name,
                position: o.mapCentre(),
                antennaHeightM: p.antennaHeightM ?? (p.kind === 'uav' ? 400 * 0.3048 : 10),
              });
              s.nodes.push(n);
            }, true);
          },
        },
        'Add',
      ),
    );
  }

  function traffic(): HTMLElement {
    const s = () => store.get();
    const rc = rateConv();
    const ru = units.get().rate;
    const classes = s().classes.map((c) => {
      const get = () => s().classes.find((x) => x.id === c.id)!;
      const set = (fn: (x: scenario.TrafficClass) => void) => up((sc) => fn(sc.classes.find((x) => x.id === c.id)!));
      return h(
        'div',
        { class: 'class-row' },
        h('div', { class: 'class-name' }, c.label, c.isC2 ? h('span', { class: 'role-tag' }, 'C2') : null),
        h(
          'div',
          { class: 'row3' },
          numberField(b, { label: 'Priority', get: () => get().priority, set: (v) => set((x) => void (x.priority = v)), min: 1, max: 9, step: 1, help: '1 = first' }),
          numberField(b, { label: 'Rate', unit: ru, get: () => get().rateBps, set: (v) => set((x) => void (x.rateBps = v)), ...rc, min: 0 }),
          numberField(b, { label: 'Packet', unit: 'B', get: () => get().packetBytes, set: (v) => set((x) => void (x.packetBytes = v)), min: 1, step: 1 }),
        ),
        c.isVideo && lib.videoPresets.length
          ? selectField(b, {
              label: 'Camera / codec preset',
              options: [{ value: '', label: 'Custom rate' }, ...lib.videoPresets.map((p) => ({ value: p.id, label: p.label }))],
              get: () => lib.videoPresets.find((p) => p.rateBps === get().rateBps)?.id ?? '',
              set: (v) => {
                const p = lib.videoPresets.find((x) => x.id === v);
                if (p) set((x) => void (x.rateBps = p.rateBps));
              },
            })
          : null,
      );
    });
    const nodeOpts = () => s().nodes.map((n) => ({ value: n.id, label: n.name }));
    const flows = s().flows.map((f) => {
      const get = () => s().flows.find((x) => x.id === f.id)!;
      const set = (fn: (x: scenario.ScenarioFlow) => void) => up((sc) => fn(sc.flows.find((x) => x.id === f.id)!));
      return h(
        'div',
        { class: 'flow-row' },
        h(
          'div',
          { class: 'row3' },
          selectField(b, { label: 'Class', options: s().classes.map((c) => ({ value: c.id, label: c.label })), get: () => get().classId, set: (v) => set((x) => void (x.classId = v)) }),
          selectField(b, { label: 'From', options: nodeOpts(), get: () => get().src, set: (v) => set((x) => void (x.src = v)) }),
          selectField(b, { label: 'To', options: nodeOpts(), get: () => get().dst, set: (v) => set((x) => void (x.dst = v)) }),
        ),
        h('button', { type: 'button', class: 'btn-quiet danger small', onclick: () => up((sc) => void (sc.flows = sc.flows.filter((x) => x.id !== f.id)), true) }, 'Remove flow'),
      );
    });
    return h(
      'details',
      { class: 'panel' },
      h('summary', {}, 'Traffic', assumed.cloneNode(true)),
      h('p', { class: 'help' }, 'Strict priority by number (assumed: MeshUltra policy not public). Within a class, flows share a common fraction of their demand.'),
      ...classes,
      h('h3', { class: 'sub' }, 'Flows'),
      ...flows,
      h(
        'button',
        {
          type: 'button',
          class: 'btn-quiet',
          onclick: () =>
            up((sc) => {
              const a = sc.nodes[0]?.id ?? '';
              const z = sc.nodes[1]?.id ?? a;
              let k = sc.flows.length + 1;
              while (sc.flows.some((x) => x.id === `flow${k}`)) k++;
              sc.flows.push({ id: `flow${k}`, classId: sc.classes[0]!.id, src: a, dst: z });
            }, true),
        },
        'Add flow',
      ),
    );
  }

  function requirements(): HTMLElement {
    const r = () => store.get().requirements;
    const set = (fn: (x: Scenario['requirements']) => void) => up((s) => fn(s.requirements));
    return h(
      'details',
      { class: 'panel' },
      h('summary', {}, 'Requirements'),
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'C2 margin', unit: '×', get: () => r().c2MarginFactor, set: (v) => set((x) => void (x.c2MarginFactor = v)), min: 1, max: 10 }),
        numberField(b, { label: 'C2 round trip limit', unit: 's', get: () => r().c2RoundTripLimitS, set: (v) => set((x) => void (x.c2RoundTripLimitS = v)), min: 0.05, max: 10 }),
      ),
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'Failsafe timeout', unit: 's', get: () => r().failsafeTimeoutS, set: (v) => set((x) => void (x.failsafeTimeoutS = v)), min: 0.1 }),
        numberField(b, { label: 'Failsafe margin', unit: 's', get: () => r().failsafeMarginS, set: (v) => set((x) => void (x.failsafeMarginS = v)), min: 0 }),
      ),
      numberField(b, { label: 'Minimum usable video', unit: units.get().rate, get: () => r().videoMinBps, set: (v) => set((x) => void (x.videoMinBps = v)), ...rateConv(), min: 0 }),
    );
  }

  function satellite(): HTMLElement {
    const s = () => store.get().satellite;
    const ru = units.get().rate;
    const rc = rateConv();
    const services = s().services.map((sv) => {
      const get = () => s().services.find((x) => x.id === sv.id)!;
      const set = (fn: (x: (typeof sv)) => void) => up((sc) => fn(sc.satellite.services.find((x) => x.id === sv.id)!));
      const fin = (v: number) => (Number.isFinite(v) ? v : NaN);
      return h(
        'details',
        { class: 'sub-panel' },
        h('summary', {}, sv.label),
        h(
          'div',
          { class: 'row2' },
          numberField(b, { label: 'Up (terminal → network)', unit: ru, get: () => fin(get().upBps), set: (v) => set((x) => void (x.upBps = v)), ...rc, min: 0, help: Number.isFinite(sv.upBps) ? undefined : 'Not limiting' }),
          numberField(b, { label: 'Down', unit: ru, get: () => fin(get().downBps), set: (v) => set((x) => void (x.downBps = v)), ...rc, min: 0 }),
        ),
        sv.orbit === 'GEO'
          ? h(
              'div',
              { class: 'row2' },
              numberField(b, { label: 'Satellite longitude', unit: '°E', get: () => get().satLonDeg ?? 0, set: (v) => set((x) => void (x.satLonDeg = v)), min: -180, max: 180 }),
              numberField(b, { label: 'Processing per pass', unit: 's', get: () => get().processingS, set: (v) => set((x) => void (x.processingS = v)), min: 0 }),
            )
          : numberField(b, { label: 'One-way pass delay', unit: 's', get: () => get().passDelayS ?? 0, set: (v) => set((x) => void (x.passDelayS = v)), min: 0 }),
        numberField(b, { label: 'Availability', unit: '%', get: () => get().availability * 100, set: (v) => set((x) => void (x.availability = v / 100)), min: 0, max: 100, decimals: 2 }),
      );
    });
    return h(
      'details',
      { class: 'panel' },
      h('summary', {}, 'Satellite links', assumed.cloneNode(true)),
      selectField(b, {
        label: 'C2 policy',
        options: Object.entries(POLICY_LABEL).map(([value, label]) => ({ value, label })),
        get: () => s().policy,
        set: (v) => up((x) => void (x.satellite.policy = v as Scenario['satellite']['policy'])),
      }),
      numberField(b, { label: 'Internet delay (gateway to far end)', unit: 's', get: () => s().internetDelayS, set: (v) => up((x) => void (x.satellite.internetDelayS = v)), min: 0 }),
      h('p', { class: 'help' }, 'Rates are what the UAS operation can use, per direction. Velaris 128 kbit/s and the Canberra gateway are assumed until Viasat confirms (SPEC §6.9a, §13).'),
      ...services,
    );
  }

  function mac(): HTMLElement {
    const m = () => store.get().mac;
    const set = (fn: (x: Scenario['mac']) => void) => up((s) => fn(s.mac));
    return h(
      'details',
      { class: 'panel' },
      h('summary', {}, 'Mesh MAC', assumed.cloneNode(true)),
      h('p', { class: 'help' }, 'MeshUltra MAC is not public. Stand-in model η(N) = max(η0 − δ·N, floor), times the scheduling factor (SPEC §6.4), until calibrated.'),
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'η0', get: () => m().eta0, set: (v) => set((x) => void (x.eta0 = v)), min: 0.05, max: 1, decimals: 2 }),
        numberField(b, { label: 'δ per node', get: () => m().deltaPerNode, set: (v) => set((x) => void (x.deltaPerNode = v)), min: 0, max: 0.1, decimals: 3 }),
      ),
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'η floor', get: () => m().etaFloor, set: (v) => set((x) => void (x.etaFloor = v)), min: 0, max: 1, decimals: 2 }),
        numberField(b, { label: 'Scheduling factor', get: () => m().schedulingFactor, set: (v) => set((x) => void (x.schedulingFactor = v)), min: 0.1, max: 1, decimals: 2 }),
      ),
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'Slot delay', unit: 's', get: () => m().slotDelayS, set: (v) => set((x) => void (x.slotDelayS = v)), min: 0, decimals: 3 }),
        numberField(b, { label: 'Interference margin', unit: 'dB', get: () => m().interferenceMarginDb, set: (v) => set((x) => void (x.interferenceMarginDb = v)), min: 0, max: 20 }),
      ),
    );
  }

  function missionPanel(): HTMLElement {
    const s = () => store.get();
    const m = () => s().mission!;
    const set = (fn: (x: scenario.LogisticsMission) => void, rebuild = false) => up((sc) => fn(sc.mission!), rebuild);
    const toggle = checkField(b, {
      label: 'Logistics delivery mission (time stepped)',
      get: () => !!s().mission,
      set: (v) =>
        up((sc) => {
          if (!v) delete sc.mission;
          else {
            const mm = scenario.defaultLogisticsMission(sc, lib);
            if (mm) {
              sc.mission = mm;
              sc.seed ??= lib.missionDefaults.seed;
            }
          }
        }, true),
    });
    if (!s().mission)
      return h(
        'details',
        { class: 'panel', open: true },
        h('summary', {}, 'Mission'),
        toggle,
        h('p', { class: 'help' }, 'Without a mission the analysis is one snapshot at the node positions. A mission needs a UAV and two other nodes (launch and receiving ship).'),
      );
    const nodeOpts = (f: (n: ScenarioNode) => boolean) => s().nodes.filter(f).map((n) => ({ value: n.id, label: n.name }));
    const ac = altConv();
    const au = units.get().alt;
    return h(
      'details',
      { class: 'panel', open: true },
      h('summary', {}, 'Mission', assumed.cloneNode(true)),
      toggle,
      selectField(b, { label: 'UAV', options: nodeOpts((n) => n.kind === 'uav'), get: () => m().uavId, set: (v) => set((x) => void (x.uavId = v), true) }),
      h(
        'div',
        { class: 'row2' },
        selectField(b, { label: 'Launch from', options: nodeOpts((n) => n.id !== m().uavId), get: () => m().launchId, set: (v) => set((x) => void (x.launchId = v)) }),
        selectField(b, { label: 'Deliver to', options: nodeOpts((n) => n.id !== m().uavId), get: () => m().receiveId, set: (v) => set((x) => void (x.receiveId = v)) }),
      ),
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'Cruise altitude', unit: au, get: () => m().cruiseAltM, set: (v) => set((x) => void (x.cruiseAltM = v)), ...ac, min: 1, decimals: 0 }),
        numberField(b, { label: 'Deck height', unit: au, get: () => m().deckAltM, set: (v) => set((x) => void (x.deckAltM = v)), ...ac, min: 0, decimals: 0 }),
      ),
      h(
        'div',
        { class: 'row2' },
        selectField(b, {
          label: 'Delivery',
          options: [
            { value: 'hover', label: 'Hover, lower on a strop' },
            { value: 'land', label: 'Land on deck' },
          ],
          get: () => m().delivery,
          set: (v) => set((x) => void (x.delivery = v as 'hover' | 'land')),
        }),
        numberField(b, { label: 'Hover height', unit: au, get: () => m().hoverAltM, set: (v) => set((x) => void (x.hoverAltM = v)), ...ac, min: 1, decimals: 0 }),
      ),
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'Hold over ship', unit: 's', get: () => m().holdS, set: (v) => set((x) => void (x.holdS = v)), min: 0, help: 'Assumed 300 s' }),
        checkField(b, { label: 'Return to launch', get: () => m().returnToLaunch, set: (v) => set((x) => void (x.returnToLaunch = v)) }),
      ),
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'Cruise speed', unit: units.get().speed, get: () => m().cruiseSpeedMps, set: (v) => set((x) => void (x.cruiseSpeedMps = v)), ...speedConv(), min: 0.1, decimals: 1, help: 'Phoenix 16 m/s (operator manual)' }),
        numberField(b, { label: 'Climb / descent rate', unit: 'm/s', get: () => m().verticalSpeedMps, set: (v) => set((x) => void (x.verticalSpeedMps = v)), min: 0.1, help: 'Assumed 2.5 m/s' }),
      ),
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'Endurance (published)', unit: 'h', get: () => m().enduranceS / 3600, set: (v) => set((x) => void (x.enduranceS = v * 3600)), min: 0.1, decimals: 2, help: 'Phoenix up to 6 h' }),
        numberField(b, { label: 'Range (published)', unit: units.get().range, get: () => m().maxRangeM, set: (v) => set((x) => void (x.maxRangeM = v)), ...rangeConv(), min: 1, decimals: 0, help: 'Phoenix up to 340 km' }),
      ),
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'Landing reserve', unit: '%', get: () => m().landingReserveFraction * 100, set: (v) => set((x) => void (x.landingReserveFraction = v / 100)), min: 0, max: 90, help: 'Assumed 30 % battery on landing' }),
        numberField(b, { label: 'Turn rate', unit: '°/s', get: () => m().turnRateDegS, set: (v) => set((x) => void (x.turnRateDegS = v)), min: 0.1, max: 30, help: 'Sets bank in turns (satellite masking)' }),
      ),
      h(
        'div',
        { class: 'row2' },
        numberField(b, { label: 'Time step', unit: 's', get: () => m().stepS, set: (v) => set((x) => void (x.stepS = v)), min: 1, max: 600, step: 1, help: 'SPEC §7 default 5 s' }),
        numberField(b, { label: 'Random seed', get: () => s().seed ?? 1, set: (v) => up((x) => void (x.seed = Math.round(v))), step: 1, help: 'LEO handover outages' }),
      ),
    );
  }

  function rebuild() {
    b.clear();
    const s = store.get();
    root.replaceChildren(
      h('h2', { class: 'section' }, 'Scenario'),
      h('p', { class: 'scenario-name' }, s.name),
      checkField(b, { label: 'Also solve the ideal multi-path LP (SPEC §6.6)', get: () => store.get().ideal, set: (v) => up((x) => void (x.ideal = v)) }),
      environment(),
      missionPanel(),
      section('Nodes'),
      ...s.nodes.map((n, i) => nodePanel(n, i)),
      addNode(),
      section('Traffic and requirements'),
      traffic(),
      requirements(),
      section('Satellite and MAC'),
      satellite(),
      mac(),
    );
  }

  return { rebuild, sync: () => b.sync() };
}

function uniqueId(s: Scenario, base: string): string {
  let k = 1;
  while (s.nodes.some((n) => n.id === `${base}${k}`)) k++;
  return `${base}${k}`;
}
