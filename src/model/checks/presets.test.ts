import { describe, expect, it } from 'vitest';
import antennas from '../../../public/data/presets/antennas.json';
import phy from '../../../public/data/presets/phy.json';
import platforms from '../../../public/data/presets/platforms.json';
import radios from '../../../public/data/presets/radios.json';
import mesh from '../../../public/data/presets/mesh.json';
import satellite from '../../../public/data/presets/satellite.json';

/** CLAUDE.md: every preset value carries its source, so every displayed number is traceable. */
const SOURCES = new Set(['datasheet', 'derived', 'assumed', 'calibrated', 'silvus-derived', 'integrator']);

function valued(o: unknown, path: string, out: [string, Record<string, unknown>][]) {
  if (Array.isArray(o)) o.forEach((x, i) => valued(x, `${path}[${i}]`, out));
  else if (o && typeof o === 'object') {
    const r = o as Record<string, unknown>;
    if ('value' in r) out.push([path, r]);
    else for (const [k, v] of Object.entries(r)) valued(v, `${path}.${k}`, out);
  }
  return out;
}

describe('preset files', () => {
  const files = { radios, antennas, platforms, phy, mesh, satellite };
  for (const [name, data] of Object.entries(files))
    it(`${name}.json: every value has a recognised source`, () => {
      const vs = valued(data, name, []);
      expect(vs.length).toBeGreaterThan(0);
      for (const [p, v] of vs) expect(SOURCES.has(v.source as string), `${p}: source "${String(v.source)}"`).toBe(true);
    });

  it('platforms reference existing radios and antennas', () => {
    const r = new Set(radios.radios.map((x) => x.id));
    const a = new Set(antennas.antennas.map((x) => x.id));
    for (const p of platforms.platforms) {
      expect(r.has(p.radio), p.id).toBe(true);
      expect(a.has(p.antenna), p.id).toBe(true);
    }
  });

  it('satellite presets: Velaris 128 kbit/s each way, Canberra gateway; C2 round-trip limit 2.0 s, failsafe 20 s (Shane, 16 Dec 2026)', () => {
    const v = satellite.services.find((x) => x.id === 'velaris')!;
    expect(v.upBps.value).toBe(128_000);
    expect(v.downBps.value).toBe(128_000);
    expect(v.gateway!.label).toBe('Canberra');
    expect(satellite.services.map((x) => x.id)).toContain('starlink-welfare');
    expect(satellite.services.map((x) => x.id)).toContain('ka-geo-welfare');
    expect(mesh.requirements.c2RoundTripLimitS.value).toBe(2.0);
    expect(mesh.requirements.failsafeTimeoutS.value).toBe(20);
  });

  it('USV default antenna height is 1.5 m (agreed 15 Dec 2026)', () => {
    expect(platforms.platforms.find((p) => p.id === 'usv-2_5m')!.antennaHeightM!.value).toBe(1.5);
  });
});
