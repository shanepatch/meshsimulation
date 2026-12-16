import type { mission, scenario } from '../model';

/**
 * Messages between the UI and the model worker. The UI never does maths (CLAUDE.md): every analysis runs
 * in a worker, which also holds the HiGHS LP solver for the ideal mode. Mission runs and sweeps (M6) run in
 * a second worker instance so they can be stopped (terminated) without touching the live analysis.
 */
export interface SelfTestResult {
  /** HiGHS WebAssembly loaded from the bundled asset (no CDN). */
  highs: boolean;
  /** Ideal C2 margin of a one-hop check network (expected 0.85·η(2)·1 Mbit/s ÷ 70 kbit/s = 9.471). */
  idealC2Margin: number;
  ms: number;
}

type Lib = Pick<scenario.Library, 'modes' | 'numerology'>;
export type Request =
  | { id: number; kind: 'selfTest' }
  | { id: number; kind: 'analyse'; scenario: scenario.Scenario; lib: Lib; timeS?: number }
  | {
      id: number;
      kind: 'profile';
      scenario: scenario.Scenario;
      lib: Lib;
      movingId: string;
      start: { lat: number; lon: number };
      end: { lat: number; lon: number };
    }
  | { id: number; kind: 'run'; scenario: scenario.Scenario; lib: Lib; stepS?: number }
  | { id: number; kind: 'sweep'; scenario: scenario.Scenario; lib: Lib; x: mission.SweepAxis; y: mission.SweepAxis | null; stepS?: number };
export type Results = {
  selfTest: SelfTestResult;
  analyse: mission.MomentAnalysis;
  profile: scenario.RouteProfile;
  run: mission.MissionResult;
  sweep: mission.SweepResult;
};
export type Response =
  | { id: number; ok: true; result: Results[keyof Results] }
  | { id: number; ok: false; error: string }
  | { id: number; progress: number };
