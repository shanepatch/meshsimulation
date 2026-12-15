import { describe, expect, it } from 'vitest';
import { analyseScenario } from './analyse';
import { bellambi, env, phoenix } from './fixtures/nmp1983';
import { DEFAULT_OBSTACLES } from './fixtures/obstacles';
import { defaultScenario } from './fixtures/scenario';
import { angleDiff, initialBearing } from './geo';
import { activeObstacles, nodeShadows } from './obstacles';

const obstacles = activeObstacles(DEFAULT_OBSTACLES);
const hill60 = obstacles.find((o) => o.name.startsWith('Hill 60'))!;

describe('activeObstacles', () => {
  it('skips unconfirmed positions and disabled entries', () => {
    expect(obstacles.map((o) => o.name)).not.toContain('Bass Islet');
    expect(activeObstacles(DEFAULT_OBSTACLES.map((d) => ({ ...d, enabled: false })))).toHaveLength(0);
  });
});

describe('nodeShadows', () => {
  it('Bellambi: Hill 60 shadow lies on the bearing to Hill 60', () => {
    const sh = nodeShadows(bellambi, phoenix, env, [hill60]);
    expect(sh).toHaveLength(1);
    const rays = sh[0]!.groups.flat();
    const bO = initialBearing(bellambi.position, hill60);
    for (const r of rays) expect(Math.abs(angleDiff(r.bearingDeg, bO))).toBeLessThan(3);
    // Shadow starts beyond the obstacle
    const dO = 13e3;
    for (const r of rays) expect(r.startM).toBeGreaterThan(dO);
  });

  it('moving the node moves the shadow (and changes its geometry)', () => {
    const moved = { ...bellambi, position: { lat: bellambi.position.lat, lon: bellambi.position.lon + 0.05 } };
    const a = nodeShadows(bellambi, phoenix, env, [hill60])[0]!.groups.flat();
    const b = nodeShadows(moved, phoenix, env, [hill60])[0]!.groups.flat();
    const mid = (rs: typeof a) => rs[Math.floor(rs.length / 2)]!.bearingDeg;
    expect(Math.abs(angleDiff(mid(a), initialBearing(bellambi.position, hill60)))).toBeLessThan(1);
    expect(Math.abs(angleDiff(mid(b), initialBearing(moved.position, hill60)))).toBeLessThan(1);
    expect(Math.abs(angleDiff(mid(a), mid(b)))).toBeGreaterThan(10);
  });

  it('a higher antenna clears more: shadow starts further out, or disappears', () => {
    const tall = { ...bellambi, antennaAmslM: 60 };
    const low = nodeShadows(bellambi, phoenix, env, [hill60])[0]!.groups.flat();
    const hi = nodeShadows(tall, phoenix, env, [hill60]);
    const minStart = (rs: { startM: number }[]) => Math.min(...rs.map((r) => r.startM));
    if (hi.length) expect(minStart(hi[0]!.groups.flat())).toBeGreaterThan(minStart(low));
  });
});

describe('analyseScenario with obstacles', () => {
  it('reports leg shadows and radial shadows per node', () => {
    const a = analyseScenario(defaultScenario());
    const bel = a.nodes.find((n) => n.node.id === 'bellambi')!;
    console.log(
      'Bellambi radial shadows:',
      bel.shadows.map((s) => `${s.obstacle} J≤${s.maxLossDb.toFixed(1)} dB, ${s.groups.flat().length} rays, from ${(Math.min(...s.groups.flat().map((r) => r.startM)) / 1e3).toFixed(1)} km`),
    );
    console.log('Bellambi leg shadows:', bel.legShadows.map((r) => `${r.obstacle} ${(r.startX / 1e3).toFixed(1)}–${(r.endX / 1e3).toFixed(1)} km J≤${r.maxLossDb.toFixed(1)}`));
    expect(bel.shadows.length).toBeGreaterThan(0);
  });
  it('still fast with obstacles (< 50 ms)', () => {
    const s = defaultScenario();
    analyseScenario(s);
    const t0 = performance.now();
    analyseScenario(s);
    const ms = performance.now() - t0;
    console.log(`analyseScenario with obstacles: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(50);
  });
});
