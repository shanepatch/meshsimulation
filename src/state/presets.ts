import { scenario } from '../model';

/** Load the preset JSON files (bundled under data/presets) and build the model library. */
export async function loadLibrary(): Promise<{ lib: scenario.Library; files: scenario.PresetFiles }> {
  const names = ['radios', 'antennas', 'platforms', 'phy', 'mesh', 'satellite'] as const;
  const json = await Promise.all(
    names.map((n) =>
      fetch(`./data/presets/${n}.json`).then((r) => {
        if (!r.ok) throw new Error(`data/presets/${n}.json: HTTP ${r.status}`);
        return r.json() as Promise<Record<string, unknown>>;
      }),
    ),
  );
  const files = Object.fromEntries(names.map((n, i) => [n, json[i]])) as unknown as scenario.PresetFiles;
  return { lib: scenario.buildLibrary(files), files };
}

const KEY = 'meshsim.scenario';
/** Last scenario from localStorage (full save/load/share arrives in M8). */
export function loadStored(): scenario.Scenario | null {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? 'null') as scenario.Scenario | null;
    return j && j.version === 1 && Array.isArray(j.nodes) ? j : null;
  } catch {
    return null;
  }
}
export function store(s: scenario.Scenario): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage full or unavailable */
  }
}
