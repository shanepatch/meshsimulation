import type { scenario } from '../model';

/**
 * Messages between the UI and the model worker. The UI never does maths (CLAUDE.md): every analysis runs
 * in the worker, which also holds the HiGHS LP solver for the ideal mode. Sweeps (M6) use the same worker.
 */
export interface SelfTestResult {
  /** HiGHS WebAssembly loaded from the bundled asset (no CDN). */
  highs: boolean;
  /** Ideal C2 margin of a one-hop check network (expected 0.85·η(2)·1 Mbit/s ÷ 70 kbit/s = 9.471). */
  idealC2Margin: number;
  ms: number;
}

export type Request =
  | { id: number; kind: 'selfTest' }
  | { id: number; kind: 'analyse'; scenario: scenario.Scenario; lib: Pick<scenario.Library, 'modes' | 'numerology'> }
  | {
      id: number;
      kind: 'profile';
      scenario: scenario.Scenario;
      lib: Pick<scenario.Library, 'modes' | 'numerology'>;
      movingId: string;
      start: { lat: number; lon: number };
      end: { lat: number; lon: number };
    };
export type Results = { selfTest: SelfTestResult; analyse: scenario.ScenarioAnalysis; profile: scenario.RouteProfile };
export type Response = { id: number; ok: true; result: Results[keyof Results] } | { id: number; ok: false; error: string };
