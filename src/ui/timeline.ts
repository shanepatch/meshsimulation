import type { mission } from '../model';
import { h } from './dom';
import { dist, hms, hours, pct, times } from './format';

/**
 * Mission time strip (M6c): play/pause, time slider, the phase at the current time and the mission summary
 * from the worker's run. Shown only when the scenario has a mission. The slider only sets the time; the
 * analysis of that moment comes from the worker.
 */
export interface TimelineApi {
  /** Mission timing from the moment analysis (duration, current time, phase). */
  setMoment(m: { timeS: number | null; phase: string | null; durationS: number | null }): void;
  setRun(r: mission.MissionResult | null): void;
  setProgress(f: number | null): void;
  /** Jump to a time (chart click, table row) and analyse that moment. */
  setTime(t: number): void;
  readonly time: number | undefined;
}

export function createTimeline(root: HTMLElement, o: { onTime(t: number): void; onStop(): void; onRun(): void }): TimelineApi {
  let t: number | undefined;
  let duration = 0;
  let step = 5;
  let playing: number | undefined;
  const play = h('button', { type: 'button', class: 'btn-quiet play', title: 'Play / pause', 'aria-label': 'Play' }, '▶');
  const slider = h('input', { type: 'range', min: 0, max: 1, step: 1, value: 0, 'aria-label': 'Mission time' }) as HTMLInputElement;
  const label = h('output', { class: 'tl-time' }, '—');
  const phase = h('span', { class: 'tl-phase' }, '');
  const summary = h('div', { class: 'tl-summary' });
  const prog = h('progress', { max: 1, value: 0, hidden: true }) as HTMLProgressElement;
  const stop = h('button', { type: 'button', class: 'btn-quiet danger small', hidden: true, onclick: () => o.onStop() }, 'Stop');
  const rerun = h('button', { type: 'button', class: 'btn-quiet small', title: 'Run the mission again', onclick: () => o.onRun() }, 'Run');
  root.replaceChildren(h('div', { class: 'tl-row' }, play, slider, label, phase), h('div', { class: 'tl-row tl-sub' }, summary, prog, stop, rerun));

  const set = (v: number, notify = true) => {
    t = Math.min(Math.max(v, 0), duration);
    slider.value = String(t);
    label.textContent = `${hms(t)} / ${hms(duration)}`;
    if (notify) o.onTime(t);
  };
  slider.addEventListener('input', () => set(Number(slider.value)));
  const pause = () => {
    clearInterval(playing);
    playing = undefined;
    play.textContent = '▶';
    play.setAttribute('aria-label', 'Play');
  };
  play.addEventListener('click', () => {
    if (playing !== undefined) return pause();
    if ((t ?? 0) >= duration) set(0);
    play.textContent = '❚❚';
    play.setAttribute('aria-label', 'Pause');
    // About 2 minutes of real time for a 3.6 h mission: one step per tick, faster for long missions.
    const per = Math.max(step, duration / 600);
    playing = window.setInterval(() => {
      if ((t ?? 0) >= duration) return pause();
      set((t ?? 0) + per);
    }, 200);
  });

  return {
    setMoment(m) {
      root.hidden = m.durationS === null;
      if (m.durationS === null) return pause();
      duration = m.durationS;
      slider.max = String(duration);
      slider.step = String(step);
      phase.textContent = m.phase ?? '';
      if (m.timeS !== null) set(m.timeS, false);
    },
    setRun(r) {
      if (!r) {
        summary.replaceChildren();
        return;
      }
      step = r.summary.stepS;
      slider.step = String(step);
      const s = r.summary;
      const e = s.endurance;
      summary.replaceChildren(
        h('span', { class: s.fractionC2Met >= 1 ? 'ok' : 'warn' }, `C2 met ${pct(s.fractionC2Met, 1)} of the time`),
        ` · min C2 margin ${times(s.minC2Margin)} at ${hms(s.minC2MarginAtS)}`,
        ` · C2 via satellite ${hms(s.c2OnBackhaulS)}`,
        ` · video met ${pct(s.fractionVideoMet, 1)}`,
        ' · ',
        h('span', { class: e.ok ? 'ok' : 'warn', title: e.messages.join('\n') || 'Within usable endurance and range' }, `${hours(e.durationS)} / ${dist(e.distanceM, 0)} of ${hours(e.usableEnduranceS)} / ${dist(e.usableRangeM, 0)} usable`),
        ` · ${r.outages.length} LEO handover outage${r.outages.length === 1 ? '' : 's'} (seed ${r.seed}) · ${s.steps} steps of ${s.stepS} s`,
        r.stopped ? ' · stopped' : '',
      );
    },
    setProgress(f) {
      prog.hidden = f === null;
      stop.hidden = f === null;
      rerun.hidden = f !== null;
      if (f !== null) prog.value = f;
    },
    setTime(v) {
      set(v);
    },
    get time() {
      return t;
    },
  };
}
