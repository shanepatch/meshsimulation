// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as model from '../index';

/**
 * SPEC §12 / CLAUDE.md: src/model must run headless under Node.
 * The compile-time half of this check is `tsc -p tsconfig.model.json` (no DOM lib), run by `npm test`.
 * This is the run-time half: the whole model loads and computes in a plain Node environment.
 */
describe('headless model', () => {
  it('runs with no DOM globals', () => {
    expect(typeof (globalThis as Record<string, unknown>).window).toBe('undefined');
    expect(typeof (globalThis as Record<string, unknown>).document).toBe('undefined');
  });

  it('loads the propagation core and computes a link term', () => {
    const { radioHorizon, twoRayGainDb, fsplDb } = model.propagation;
    expect(radioHorizon(25, 0, 4 / 3)).toBeGreaterThan(20_000);
    expect(fsplDb(1000, 2.4e9)).toBeCloseTo(100.05, 1);
    expect(twoRayGainDb(10_000, 25, 120, 2.4e9).los).toBe(true);
  });
});
