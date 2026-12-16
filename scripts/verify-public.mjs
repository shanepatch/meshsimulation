// Fails if a PUBLIC_BUILD=true dist/ contains the exact preset node positions or names.
// The forbidden values are read from the fixture source, so they stay in sync with it.
// Usage: node scripts/verify-public.mjs [dist]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dist = process.argv[2] ?? 'dist';
const fixture = ['src/model/propagation/fixtures/nmp1983.ts', 'src/model/scenario/fixtures/reference.ts'].map((f) => readFileSync(f, 'utf8')).join('\n');
const forbidden = new Set();
for (const line of fixture.split('\n')) {
  if (line.includes('@public-round')) for (const m of line.matchAll(/-?\d+\.\d+/g)) {
    const v = m[0].replace(/^-/, '');
    if (Math.round(Number(v) * 100) / 100 !== Number(v)) forbidden.add(v); // only values that rounding changes
  }
  if (line.includes('@public-name')) {
    const lit = /'([^']*)'/.exec(line)?.[1];
    if (lit) forbidden.add(lit), forbidden.add(lit.split(' ')[0]);
  }
}
// Airspace data is published AIP information and may legitimately name the range, and the equipment presets name
// the stations they describe (Shane: names and positions are not sensitive; the live site uses the normal build).
// Positions are still checked in every file.
const nameOnly = (f) => !/\d/.test(f);
const namesAllowed = (f) => /airspace\.geojson$/.test(f) || /[\\/]data[\\/]presets[\\/]/.test(f);
const files = [];
const walk = (d) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : files.push(join(d, f))));
walk(dist);
let leaks = 0;
for (const f of files.filter((x) => /\.(js|html|css|json|geojson|txt|map)$/.test(x))) {
  const text = readFileSync(f, 'utf8');
  for (const tok of forbidden) {
    if (nameOnly(tok) && namesAllowed(f)) continue;
    const re = nameOnly(tok) ? new RegExp(`\\b${tok}\\b`, 'i') : new RegExp(`(?<![0-9])${tok.replace('.', '\\.')}(?![0-9])`);
    if (re.test(text)) {
      console.error(`LEAK: "${tok}" found in ${f}`);
      leaks++;
    }
  }
}
if (leaks) {
  console.error(`${leaks} leak(s): not a safe public build.`);
  process.exit(1);
}
console.log(`Public build OK: none of ${forbidden.size} protected values in ${files.length} files.`);
