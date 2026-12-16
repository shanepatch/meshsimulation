/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import pkg from './package.json';

declare const process: { env: Record<string, string | undefined> };
const PUBLIC_BUILD = process.env.PUBLIC_BUILD === 'true';

/**
 * PUBLIC_BUILD=true (spec §7): rewrite the preset node fixtures at build time so the exact OP
 * positions and names never reach the bundle. Lines marked `// @public-round` have their decimal
 * numbers rounded to 0.01°; lines marked `// @public-name X` have their string literal replaced by X.
 * scripts/verify-public.mjs then scans dist/ for any leak.
 */
function publicBuild(): Plugin {
  return {
    name: 'meshsimulation-public-build',
    enforce: 'pre',
    transform(code, id) {
      if (!PUBLIC_BUILD || !/\/src\/model\/(propagation|scenario)\/fixtures\//.test(id.replace(/\\/g, '/'))) return null;
      const out = code
        .split('\n')
        .map((line) => {
          let l = line;
          if (l.includes('@public-round')) l = l.replace(/-?\d+\.\d+/g, (m) => String(Math.round(Number(m) * 100) / 100));
          const name = /@public-name\s+(.+?)\s*$/.exec(l);
          if (name) l = l.replace(/'[^']*'/, `'${name[1]}'`);
          return l.replace(/\s*\/\/\s*@public-(name|round).*$/, '');
        })
        .join('\n');
      return { code: out, map: null };
    },
  };
}

export default defineConfig({
  // Relative base so dist/ can be uploaded under any sub-path, e.g. /uasrange/
  base: './',
  plugins: [publicBuild()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __PUBLIC_BUILD__: JSON.stringify(PUBLIC_BUILD),
  },
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
  },
});
