import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Guards the copied Range Planner core (src/model/propagation/SOURCE.md): every file must match the
 * hash recorded there, so any divergence from uasrange is deliberate and logged, never accidental.
 */
const DIR = 'src/model/propagation';

const manifest = new Map(
  [...readFileSync(join(DIR, 'SOURCE.md'), 'utf8').matchAll(/^([0-9a-f]{64}) {2}(\S+)$/gm)].map((m) => [m[2]!, m[1]!]),
);

const files: string[] = [];
const walk = (d: string) =>
  readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : files.push(join(d, f))));
walk(DIR);
const copied = files.map((f) => relative(DIR, f).replace(/\\/g, '/')).filter((f) => f !== 'SOURCE.md');

describe('propagation core matches SOURCE.md', () => {
  it('lists exactly the files in the folder', () => {
    expect([...manifest.keys()].sort()).toEqual(copied.sort());
  });
  it.each(copied)('%s is unchanged', (f) => {
    const sha = createHash('sha256').update(readFileSync(join(DIR, f))).digest('hex');
    expect(sha, `${f} differs from SOURCE.md: log the divergence and update its hash`).toBe(manifest.get(f));
  });
});
