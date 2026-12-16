// Browser smoke test of the built site (local only; no CI). Usage: npm run build && node scripts/smoke.mjs [screenshot.png]
// Serves dist/ with `vite preview`, loads the page in Chromium, waits for the model worker, and fails on any
// console error or failed same-origin request. Map tiles (the only external requests) are ignored.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
// Playwright comes from the environment (pre-installed), not a project dependency.
const { chromium } = createRequire(import.meta.url)('playwright');

const port = 4179;
const server = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort'], { stdio: 'pipe' });
const ready = new Promise((res, rej) => {
  server.stdout.on('data', (d) => /Local/.test(String(d)) && res());
  setTimeout(() => rej(new Error('preview did not start')), 20000);
});
let failed = false;
try {
  await ready;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && !/tile\.openstreetmap/.test(m.location().url ?? '') && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('requestfailed', (r) => r.url().startsWith(`http://localhost:${port}`) && errors.push(`request failed: ${r.url()}`));
  await page.goto(`http://localhost:${port}/`);
  await page.locator('#first-run button').click();
  await page.waitForFunction(() => /C2 margin|failed/.test(document.getElementById('summary')?.textContent ?? ''), null, { timeout: 30000 });
  const summary = await page.locator('#summary').textContent();
  console.log('summary:', summary);
  // Reference mission (midpoint snapshot): C2 over Velaris, 128k/50k = 2.56×, ideal LP the same.
  if (!/C2 margin2\.56×ideal 2\.56×/.test(summary ?? '')) throw new Error(`unexpected analysis: ${summary}`);
  const shot = process.argv[2];
  if (shot) await page.screenshot({ path: shot });
  // Every results tab renders; the charts tab fetches a leg profile from the worker.
  for (const t of ['network', 'link', 'charts', 'flows']) {
    await page.locator(`#tab-${t}`).click();
    if (t === 'charts') await page.waitForSelector('#pane-charts .uplot >> nth=2', { timeout: 30000 });
    if (shot) await page.screenshot({ path: shot.replace(/\.png$/, `-${t}.png`) });
  }
  // An edit recomputes: take Velaris off the UAV, and C2 has no route (ships-only network at the midpoint).
  await page.locator('details[data-node="uav"] > summary').click();
  await page.locator('details[data-node="uav"] select').filter({ hasText: 'Viasat Velaris' }).selectOption('');
  await page.waitForFunction(() => /no route/.test(document.getElementById('pane-flows')?.textContent ?? ''), null, { timeout: 30000 });
  if (shot) await page.screenshot({ path: shot.replace(/\.png$/, '-edited.png') });
  const real = errors.filter((e) => !/Failed to load resource/.test(e) || /localhost/.test(e));
  if (real.length) throw new Error(`console errors:\n${real.join('\n')}`);
  await browser.close();
  console.log('smoke: OK');
} catch (e) {
  console.error('smoke: FAILED', e.message);
  failed = true;
} finally {
  server.kill();
}
process.exit(failed ? 1 : 0);
