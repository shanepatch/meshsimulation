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
  // Reference mission at its default moment (mid outbound cruise = the M5 midpoint snapshot): C2 over
  // Velaris, 128k/50k = 2.56×, ideal LP the same.
  if (!/C2 margin now2\.56×ideal 2\.56×/.test(summary ?? '')) throw new Error(`unexpected analysis: ${summary}`);
  // The mission run (runner worker) finishes and reports.
  await page.waitForFunction(() => /Mission C2 met/.test(document.getElementById('summary')?.textContent ?? ''), null, { timeout: 60000 });
  console.log('mission:', await page.locator('.tl-summary').textContent());
  const shot = process.argv[2];
  if (shot) await page.screenshot({ path: shot });
  // Every results tab renders; the charts tab fetches a leg profile from the worker.
  for (const t of ['mission', 'network', 'link', 'charts', 'sweep', 'flows']) {
    await page.locator(`#tab-${t}`).click();
    if (t === 'charts') await page.waitForSelector('#pane-charts .uplot >> nth=2', { timeout: 30000 });
    if (t === 'mission') await page.waitForSelector('#pane-mission .uplot >> nth=1', { timeout: 30000 });
    if (t === 'link') await page.waitForSelector('#pane-link .uplot', { timeout: 30000 });
    if (t === 'sweep') {
      // A small 1-D sweep (cruise altitude, 3 points, 300 s step) in the runner worker.
      await page.locator('#pane-sweep input[aria-label="x N"]').fill('3');
      await page.locator('#pane-sweep input[aria-label="x N"]').dispatchEvent('change');
      await page.locator('#pane-sweep input[type=number] >> nth=-1').fill('300');
      await page.locator('#pane-sweep input[type=number] >> nth=-1').dispatchEvent('change');
      await page.locator('#pane-sweep button', { hasText: 'Run sweep' }).click();
      await page.waitForFunction(() => /Done: 3 runs/.test(document.getElementById('pane-sweep')?.textContent ?? ''), null, { timeout: 60000 });
      await page.waitForSelector('#pane-sweep .uplot', { timeout: 10000 });
    }
    if (shot) await page.screenshot({ path: shot.replace(/\.png$/, `-${t}.png`) });
  }
  // An edit recomputes: take Velaris off the UAV, and C2 has no route (ships-only network at the midpoint).
  await page.locator('details[data-node="uav"] > summary').click();
  await page.locator('details[data-node="uav"] select').filter({ hasText: 'Viasat Velaris' }).selectOption('');
  await page.waitForFunction(() => /no route/.test(document.getElementById('pane-flows')?.textContent ?? ''), null, { timeout: 30000 });
  if (shot) await page.screenshot({ path: shot.replace(/\.png$/, '-edited.png') });
  // The time slider moves the UAV: at t = 0 it sits on ship A's deck and C2 is a one-hop mesh link.
  await page.locator('.timeline input[type=range]').evaluate((el) => {
    el.value = '0';
    el.dispatchEvent(new Event('input'));
  });
  await page.waitForFunction(() => /0:00:00 \//.test(document.querySelector('.tl-time')?.textContent ?? '') && /1 mesh hop/.test(document.getElementById('summary')?.textContent ?? ''), null, { timeout: 30000 });
  if (shot) await page.screenshot({ path: shot.replace(/\.png$/, '-t0.png') });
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
