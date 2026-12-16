import highsLoader from 'highs';
import { describe, expect, it } from 'vitest';
import meshPreset from '../../../public/data/presets/mesh.json';
import satPreset from '../../../public/data/presets/satellite.json';
import { allocate } from '../mesh/allocate';
import { idealAllocate, type LpSolver } from '../mesh/ideal';
import { requirementFlags, type Requirements } from '../mesh/requirements';
import { route } from '../mesh/routing';
import { linkId, type DirectedLink, type Flow, type MacParams, type MeshNetwork } from '../mesh/types';
import { attachmentStatus, backhaulNetwork, type Attachment } from './backhaul';
import { bodyElevationDeg, C_MPS, EARTH_RADIUS_M, GEO_RADIUS_M, geoLook, inSector } from './geometry';
import { serviceFromPreset, type SatServicePreset } from './presets';

/**
 * SPEC §6.9 checks. Geometry reference values come from the classical closed-form look-angle formulas
 * (cos γ = cos φ·cos Δλ; d² = r² + R² − 2rR cos γ; el = atan2(cos γ − r/R, sin γ);
 * az = atan(tan|Δλ| / sin|φ|) folded by quadrant), evaluated independently in Python; the model uses ECEF
 * vectors instead.
 */
const services = (satPreset.services as unknown as SatServicePreset[]).map(serviceFromPreset);
const svc = (id: string) => services.find((s) => s.id === id)!;
const P: MacParams = {
  eta0: meshPreset.mac.eta0.value,
  deltaPerNode: meshPreset.mac.deltaPerNode.value,
  etaFloor: meshPreset.mac.etaFloor.value,
  schedulingFactor: meshPreset.mac.schedulingFactor.value,
  slotDelayS: meshPreset.mac.slotDelayS.value,
};
const REQ: Requirements = {
  c2MarginFactor: meshPreset.requirements.c2MarginFactor.value,
  c2RoundTripLimitS: meshPreset.requirements.c2RoundTripLimitS.value,
  failsafeTimeoutS: meshPreset.requirements.failsafeTimeoutS.value,
  failsafeMarginS: meshPreset.requirements.failsafeMarginS.value,
  videoMinBps: meshPreset.requirements.videoMinBps.value,
};
const OFFSHORE = { latDeg: -34.5, lonDeg: 151.2, altM: 0 };
const UAV_400FT = { ...OFFSHORE, altM: 121.92 };
const SHIP = { latDeg: -34.5, lonDeg: 152.0, altM: 25 };

describe('GEO geometry', () => {
  it('sub-satellite point: slant = R_geo − R_e = 35,786 km at 90°', () => {
    const l = geoLook({ latDeg: 0, lonDeg: 143.5, altM: 0 }, 143.5);
    expect(l.slantM).toBeCloseTo(GEO_RADIUS_M - EARTH_RADIUS_M, 3);
    expect(l.elevationDeg).toBeCloseTo(90, 9);
  });
  it('offshore NSW (−34.5°, 151.2°E) to 143.5°E: 37,138.016 km, 49.068°, azimuth 346.574°', () => {
    const l = geoLook(OFFSHORE, 143.5);
    expect(l.slantM / 1e3).toBeCloseTo(37_138.016, 2);
    expect(l.elevationDeg).toBeCloseTo(49.068, 3);
    expect(l.azimuthDeg).toBeCloseTo(346.574, 3);
  });
  it('Canberra gateway: 37,168.646 km at 48.588° to 143.5°E; 11.783° azimuth to 156°E (satellite east)', () => {
    const g = { latDeg: -35.28, lonDeg: 149.13, altM: 600 };
    expect(geoLook(g, 143.5).slantM / 1e3).toBeCloseTo(37_168.646, 2);
    expect(geoLook(g, 143.5).elevationDeg).toBeCloseTo(48.588, 3);
    expect(geoLook(g, 156).azimuthDeg).toBeCloseTo(11.783, 3);
  });
  it('a point 81.3° from the sub-satellite point sees the satellite at the horizon (cos γ = R_e/R_geo)', () => {
    const gamma = (Math.acos(EARTH_RADIUS_M / GEO_RADIUS_M) * 180) / Math.PI;
    expect(gamma).toBeCloseTo(81.3, 1);
    expect(geoLook({ latDeg: 0, lonDeg: 143.5 + gamma, altM: 0 }, 143.5).elevationDeg).toBeCloseTo(0, 9);
  });
});

describe('masking', () => {
  // Overhead satellite: elevation in the airframe frame = 90° − |bank|.
  const zenith: [number, number, number] = [0, 0, 1];
  it('bank tilts the antenna plane: 30° bank → 60°, 95° bank → −5° (shadowed)', () => {
    expect(bodyElevationDeg(zenith, 0, 30)).toBeCloseTo(60, 9);
    expect(bodyElevationDeg(zenith, 0, 95)).toBeCloseTo(-5, 9);
  });
  it('banking away from the satellite shadows it; banking towards it does not', () => {
    const l = geoLook(UAV_400FT, 143.5); // elevation 49.1°, azimuth 346.6° (NNW)
    // Heading north: right wing east. Bank 45° right tips the antenna plane away from the NNW satellite.
    const away = bodyElevationDeg(l.enu, 0, 45);
    const towards = bodyElevationDeg(l.enu, 0, -45);
    // Hand check: east component e = cos(el)·sin(az), up u = sin(el); heading north, right = east, so
    // sin(el_body) = cos45°·u ± sin45°·e. With el 49.067°, az 346.574°: e = −0.15212, u = 0.75548.
    const e = Math.cos((l.elevationDeg * Math.PI) / 180) * Math.sin((l.azimuthDeg * Math.PI) / 180);
    expect(e).toBeCloseTo(-0.15212, 4);
    expect(away).toBeCloseTo((Math.asin(Math.SQRT1_2 * (0.75548 - 0.15212)) * 180) / Math.PI, 2);
    expect(towards).toBeCloseTo((Math.asin(Math.SQRT1_2 * (0.75548 + 0.15212)) * 180) / Math.PI, 2);
    expect(away).toBeLessThan(towards);
    const st = attachmentStatus({ nodeId: 'uav', serviceId: 'velaris', position: UAV_400FT, headingDeg: 90, bankDeg: 80, bodyMaskDeg: 0 }, svc('velaris'));
    // Heading east, 80° right bank: the antenna faces south, away from the northern satellite.
    expect(st.visible).toBe(false);
    expect(st.reasons[0]).toMatch(/airframe shadowing/);
  });
  it('mask sectors wrap through the bow and mask only below their elevation', () => {
    expect(inSector(350, { fromDeg: 330, toDeg: 30, maxElevationDeg: 60 })).toBe(true);
    expect(inSector(90, { fromDeg: 330, toDeg: 30, maxElevationDeg: 60 })).toBe(false);
    const ship: Attachment = { nodeId: 's', serviceId: 'velaris', position: SHIP, headingDeg: 0, masks: [{ fromDeg: 330, toDeg: 30, maxElevationDeg: 60, label: 'mast' }] };
    expect(attachmentStatus(ship, svc('velaris')).visible).toBe(false);
    expect(attachmentStatus({ ...ship, masks: [{ fromDeg: 330, toDeg: 30, maxElevationDeg: 40 }] }, svc('velaris')).visible).toBe(true);
  });
  it('below the minimum elevation there is no service', () => {
    expect(attachmentStatus({ nodeId: 'x', serviceId: 'velaris', position: { latDeg: 0, lonDeg: 143.5 + 80, altM: 0 } }, svc('velaris')).visible).toBe(false);
  });
});

describe('latency chain', () => {
  const att: Attachment[] = [
    { nodeId: 'uav', serviceId: 'velaris', position: UAV_400FT },
    { nodeId: 'shipB', serviceId: 'starlink-welfare', position: SHIP },
  ];
  it('Velaris pass = (37,137.923 + 37,168.646 km)/c + 0.15 s = 0.39786 s', () => {
    const s = attachmentStatus(att[0]!, svc('velaris'));
    expect(s.passDelayS).toBeCloseTo((37_137_923.467 + 37_168_645.717) / C_MPS + 0.15, 6);
    expect(s.passDelayS).toBeCloseTo(0.39786, 5);
  });
  it('UAV (Velaris) → ship (Starlink welfare): 0.39786 + 0.01 + 0.04 s; capacity min(128k, 10M); both resources', () => {
    const { backhaul } = backhaulNetwork(att, services, 0.01);
    const e = backhaul.edges.get('uav~>shipB')!;
    expect(e.latencyS).toBeCloseTo(0.44786, 5);
    expect(e.capacityBps).toBe(128_000);
    expect(e.resources).toEqual(['uav:up', 'shipB:down']);
    expect(e.availability).toBeCloseTo(0.9975 * 0.99, 12);
  });
  it('terrestrial ends add no resource (not limiting)', () => {
    const { backhaul } = backhaulNetwork([att[0]!, { nodeId: 'gcs', serviceId: 'terrestrial', position: OFFSHORE }], services, 0.01);
    expect(backhaul.edges.get('uav~>gcs')!.resources).toEqual(['uav:up']);
    expect(backhaul.resources.has('gcs:down')).toBe(false);
  });
});

// Two-node test network: ship GCS 's' and UAV 'u', optional mesh link, both satellite-attached.
const MB = 1e6;
function net(meshCap: number | null, shipService = 'starlink-welfare'): MeshNetwork {
  const links = new Map<string, DirectedLink>();
  if (meshCap !== null)
    for (const [a, b] of [['s', 'u'], ['u', 's']] as const) links.set(linkId(a, b), { id: linkId(a, b), tx: a, rx: b, capacityBps: meshCap });
  const { backhaul } = backhaulNetwork(
    [
      { nodeId: 'u', serviceId: 'velaris', position: UAV_400FT },
      { nodeId: 's', serviceId: shipService, position: SHIP },
    ],
    services,
    0.01,
  );
  return { nodes: ['s', 'u'], links, hears: (t, r) => t !== r, backhaul };
}
const flows: Flow[] = [
  { id: 'c2-up', src: 's', dst: 'u', demandBps: 20_000, priority: 1, isC2: true, packetBytes: 64 },
  { id: 'c2-down', src: 'u', dst: 's', demandBps: 50_000, priority: 1, isC2: true, packetBytes: 128 },
  { id: 'video', src: 'u', dst: 's', demandBps: 2 * MB, priority: 3, isVideo: true, packetBytes: 1316 },
];
const opts = { c2MarginFactor: REQ.c2MarginFactor, c2RoundTripLimitS: REQ.c2RoundTripLimitS };

describe('routing with backhaul', () => {
  it("'mesh' ignores backhaul; 'any' uses it when there is no mesh link; 'requireBackhaul' forces it", () => {
    const n = net(null);
    expect(route(n, 'u', 's')).toBeNull();
    expect(route(n, 'u', 's', 'airtime', 'any')!.links[0]!.id).toBe('u~>s');
    expect(route(net(MB), 'u', 's', 'airtime', 'requireBackhaul')!.links[0]!.kind).toBe('backhaul');
  });
});

describe('satellite policy and allocation', () => {
  it('mesh preferred, good mesh: everything stays on the mesh', () => {
    const a = allocate(net(MB), flows, P, opts);
    expect(a.flows.every((x) => !x.viaBackhaul)).toBe(true);
  });

  it('no mesh: C2 and video go via satellite; video = 128k − 50k telemetry = 78 kbit/s on the shared Velaris uplink', () => {
    const a = allocate(net(null), flows, P, opts);
    const by = (id: string) => a.flows.find((x) => x.flow.id === id)!;
    expect(by('c2-down').viaBackhaul).toBe(true);
    expect(by('c2-down').deliveredBps).toBeCloseTo(50_000, 6);
    expect(by('video').deliveredBps).toBeCloseTo(78_000, 6);
    // C2 margin: uplink 128k/20k = 6.4, downlink 128k/50k = 2.56 → common α limited by the downlink.
    expect(a.c2Margin).toBeCloseTo(2.56, 9);
    const up = a.backhaulResources.find((r) => r.id === 'u:up')!;
    expect(up.loadBps).toBeCloseTo(128_000, 6);
    expect(requirementFlags(a, REQ).map((f) => f.kind)).toEqual([]);
  });

  it('C2 round trip over Velaris + Starlink ≈ 0.91 s; Velaris + Ka GEO welfare ≈ 1.63 s, both under 2.0 s', () => {
    const rtt = (shipSvc: string) => {
      const a = allocate(net(null, shipSvc), flows.slice(0, 2), P, opts);
      return a.flows[0]!.latencyS + a.flows[1]!.latencyS;
    };
    // Fixed delays 2 × 0.44786 s, plus serialisation (4 ms and 8 ms at 128 kbit/s) and small queueing waits.
    const r1 = rtt('starlink-welfare');
    expect(r1).toBeGreaterThan(2 * 0.44786);
    expect(r1).toBeLessThan(2 * 0.44786 + 0.02);
    const r2 = rtt('ka-geo-welfare');
    expect(r2).toBeGreaterThan(1.6);
    expect(r2).toBeLessThan(2.0);
  });

  it('mesh preferred moves C2 to satellite when the mesh fails the margin', () => {
    // Mesh 100 kbit/s: usable airtime 0.85·η(2) = 0.663 → C2 alone reaches 66.3k/70k ≈ 0.95× < 2×.
    const a = allocate(net(100_000), flows, P, opts);
    const c2 = a.flows.filter((x) => x.flow.isC2);
    expect(c2.every((x) => x.viaBackhaul)).toBe(true);
    // Video stays on the mesh (a mesh route exists).
    expect(a.flows.find((x) => x.flow.id === 'video')!.viaBackhaul).toBe(false);
  });

  it("'satPreferred' puts C2 on satellite even with a good mesh; 'both' carries C2 on each", () => {
    const sp = allocate(net(MB), flows, P, { ...opts, satPolicy: 'satPreferred' });
    expect(sp.flows.filter((x) => x.flow.isC2).every((x) => x.viaBackhaul)).toBe(true);
    const both = allocate(net(MB), flows, P, { ...opts, satPolicy: 'both' });
    expect(both.flows.map((x) => x.flow.id)).toEqual(['c2-up', 'c2-up@backhaul', 'c2-down', 'c2-down@backhaul', 'video']);
    expect(both.flows.find((x) => x.flow.id === 'c2-down@backhaul')!.redundantOf).toBe('c2-down');
    // Both copies load their paths: Velaris uplink carries the 50k telemetry copy.
    expect(both.backhaulResources.find((r) => r.id === 'u:up')!.loadBps).toBeCloseTo(50_000, 6);
  });

  it('flags: video below 64 kbit/s over satellite, failsafe shorter than round trip + margin', () => {
    const heavy = flows.map((f) => (f.id === 'c2-down' ? { ...f, demandBps: 70_000 } : f));
    const a = allocate(net(null), heavy, P, opts);
    const fl = requirementFlags(a, { ...REQ, failsafeTimeoutS: 1.5 });
    expect(fl.find((f) => f.kind === 'video-min')!.value).toBeCloseTo(58_000, 6);
    expect(fl.find((f) => f.kind === 'video-min')!.message).toMatch(/over satellite/);
    expect(fl.filter((f) => f.kind === 'failsafe').length).toBe(2);
  });
});

describe('ideal mode with backhaul', () => {
  it('no mesh: ideal C2 margin over Velaris = 128k/50k = 2.56, same as single-path', async () => {
    const solver = (await highsLoader()) as unknown as LpSolver;
    const r = idealAllocate(net(null), flows, P, solver);
    expect(r.c2Margin).toBeCloseTo(2.56, 6);
    expect(r.flows.find((x) => x.flow.id === 'video')!.servedBps).toBeCloseTo(78_000, 3);
  });
  it('mesh and satellite together: ideal C2 margin = (mesh airtime + Velaris) / demand', async () => {
    // Mesh 100 kbit/s each way: per direction 0.663 airtime shared by both directions (one clique):
    // α·(20k + 50k)/100k ≤ 0.663 on the mesh part, plus Velaris 128k each way. The LP splits each flow.
    const solver = (await highsLoader()) as unknown as LpSolver;
    const r = idealAllocate(net(100_000), flows.slice(0, 2), P, solver);
    // Upper bound check: mesh alone 0.947, Velaris alone 2.56 (downlink-limited); combined must exceed both.
    expect(r.c2Margin).toBeGreaterThan(2.56);
    // Exact: maximise α s.t. m_up + m_dn ≤ 66,300 (airtime × 100k), 20k·α − m_up ≤ 128k, 50k·α − m_dn ≤ 128k.
    // The telemetry direction binds: put all mesh airtime on it (m_up = 0 is fine while 20k·α ≤ 128k):
    // 50k·α = 128k + 66.3k → α = 3.886.
    expect(r.c2Margin).toBeCloseTo(194_300 / 50_000, 6);
  });
});
