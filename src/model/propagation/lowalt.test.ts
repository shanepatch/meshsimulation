import { describe, expect, it } from 'vitest';
import { analyseScenario } from './analyse';
import { defaultScenario } from './fixtures/scenario';
import { radioHorizon } from './tworay';

const c2At = (ft: number) => {
  const s = defaultScenario();
  s.air.altitudeAmslM = ft * 0.3048;
  return analyseScenario(s).nodes.find((n) => n.node.role === 'c2')!;
};

describe('low altitude (ship deck approach, slider down to 50 ft)', () => {
  it.each([50, 100, 200])('%i ft: finite results, horizon matches 4/3-earth geometry', (ft) => {
    const c2 = c2At(ft);
    const s = defaultScenario();
    const expected = radioHorizon(c2.node.antennaAmslM, ft * 0.3048, s.env.kFactor);
    expect(Math.abs(c2.coverage.events.horizonX! - expected)).toBeLessThan(200);
    expect(c2.coverage.events.firstLossX).not.toBeNull();
    expect(c2.coverage.events.firstLossX!).toBeGreaterThan(0);
    expect(c2.coverage.profile.samples.every((p) => !Number.isNaN(p.link.marginDb))).toBe(true);
  });
});
