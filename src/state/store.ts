import type { scenario } from '../model';

type Scenario = scenario.Scenario;

export interface ChangeOptions {
  /** Delay before recomputing (ms). Default 150. */
  delay?: number;
  /** Panels must be rebuilt (nodes or flows added/removed). */
  rebuild?: boolean;
}
type Listener = (s: Scenario, opts: Required<ChangeOptions>) => void;

/** Single mutable scenario with change notification (as in the UAS Range Planner). */
export class Store {
  private listeners: Listener[] = [];
  constructor(private s: Scenario) {}
  get(): Scenario {
    return this.s;
  }
  update(mutate: (s: Scenario) => void, opts: ChangeOptions = {}): void {
    mutate(this.s);
    this.emit(opts);
  }
  replace(s: Scenario): void {
    this.s = s;
    this.emit({ delay: 0, rebuild: true });
  }
  subscribe(fn: Listener): void {
    this.listeners.push(fn);
  }
  private emit(opts: ChangeOptions): void {
    const o = { delay: opts.delay ?? 150, rebuild: opts.rebuild ?? false };
    for (const fn of this.listeners) fn(this.s, o);
  }
}
