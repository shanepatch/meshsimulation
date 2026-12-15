import { describe, expect, it } from 'vitest';
import { defaultScenario } from './fixtures/scenario';
import { decodeScenarioHash, encodeScenarioHash, parseScenario, ScenarioError, serializeScenario } from './scenarioIO';

const defaults = defaultScenario();

describe('scenario files', () => {
  it('round-trips through serialize/parse unchanged', () => {
    const s = defaultScenario();
    s.air.altitudeAmslM = 1234;
    s.nodes[1]!.boresightDeg = 175;
    const { scenario, issues } = parseScenario(serializeScenario(s), defaults);
    expect(issues).toEqual([]);
    expect(scenario).toEqual(s);
  });

  it('accepts a bare scenario object and fills missing fields from defaults', () => {
    const { scenario } = parseScenario(
      { nodes: [{ name: 'A', position: { lat: -35, lon: 151 }, role: 'c2' }], air: { altitudeAmslM: 500 } },
      defaults,
    );
    expect(scenario.nodes[0]!.name).toBe('A');
    expect(scenario.nodes[0]!.antennaAmslM).toBe(defaults.nodes[0]!.antennaAmslM);
    expect(scenario.air.altitudeAmslM).toBe(500);
    expect(scenario.air.groundSpeedMps).toBe(defaults.air.groundSpeedMps);
    expect(scenario.env).toEqual(defaults.env);
    expect(scenario.obstacles).toEqual(defaults.obstacles);
  });

  it('fixes roles so exactly one node is C2', () => {
    const s = defaultScenario();
    s.nodes.forEach((n) => (n.role = 'c2'));
    const { scenario, issues } = parseScenario(JSON.stringify(s), defaults);
    expect(scenario.nodes.filter((n) => n.role === 'c2')).toHaveLength(1);
    expect(issues.length).toBeGreaterThan(0);
  });

  it('keeps unconfirmed obstacle positions as null', () => {
    const { scenario } = parseScenario(serializeScenario(defaultScenario()), defaults);
    expect(scenario.obstacles.find((o) => o.id === 'bass-islet')!.lat).toBeNull();
  });

  it.each([
    ['not json', 'Not a JSON file'],
    [JSON.stringify({ app: 'other', scenario: {} }), 'not a UAS Range Planner'],
    [JSON.stringify({ nodes: [] }), 'no ground nodes'],
    [JSON.stringify({ nodes: [{ name: 'x', position: { lat: 'a', lon: 1 } }] }), 'invalid position'],
  ])('rejects %s', (input, msg) => {
    expect(() => parseScenario(input, defaults)).toThrow(ScenarioError);
    expect(() => parseScenario(input, defaults)).toThrow(new RegExp(msg));
  });
});

describe('share link encoding', () => {
  it('round-trips and is URL-safe', async () => {
    const s = defaultScenario();
    const h = await encodeScenarioHash(s);
    expect(h).toMatch(/^[A-Za-z0-9_-]+$/);
    console.log(`share hash length: ${h.length} chars`);
    const { scenario } = parseScenario(await decodeScenarioHash(h), defaults);
    expect(scenario).toEqual(s);
  });
});
