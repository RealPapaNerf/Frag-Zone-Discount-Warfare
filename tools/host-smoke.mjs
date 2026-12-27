/**
 * Pressing Host on a phone, against the real build: once normally, and once as
 * somebody whose page was opened before the last deploy, so the networking file
 * it asks for has been deleted from the server.
 *
 *   node tools/host-smoke.mjs
 */
import { chromium, devices } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';

const PORT = 4182;
const OUT = 'tmp/touch';
mkdirSync(OUT, { recursive: true });
if (spawnSync('npx', ['vite', 'build', '--logLevel', 'error'], { stdio: 'inherit' }).status !== 0) process.exit(1);
const exe = ['/usr/bin/chromium', '/usr/bin/google-chrome'].find(existsSync);
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { detached: true, stdio: 'ignore' });
const problems = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) problems.push(what); };

try {
  await new Promise((r) => setTimeout(r, 1500));
  const browser = await chromium.launch({
    ...(exe ? { executablePath: exe } : {}),
    args: ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu'],
  });
  for (const stale of [false, true]) {
    const phone = await browser.newContext({ ...devices['Pixel 7 landscape'], viewport: { width: 844, height: 390 } });
    const page = await phone.newPage();
    let missing = stale;
    await page.addInitScript(() => { navigator.share = async (data) => { window.__shared = data; }; });
    page.on('pageerror', (e) => problems.push(`${stale ? 'stale' : 'normal'}: page error: ${e.message}`));
    await page.route(/assets\/rooms-.*\.js/, (route) => (missing ? route.fulfill({ status: 404, body: '' }) : route.continue()));
    await page.goto(`http://localhost:${PORT}/?library=off`);
    await page.waitForSelector('#splash', { state: 'visible', timeout: 8000 }).catch(() => {});
    await page.tap('#splash').catch(() => {});
    await page.waitForSelector('#m-start');
    await page.tap('#m-mode-seg [data-net=host]');
    await page.fill('#m-room', '');
    await page.tap('#m-start');
    await page.waitForTimeout(400);
    check(await page.evaluate(() => {
      const el = document.getElementById('m-net-status');
      const box = el.getBoundingClientRect();
      return el.textContent.includes('room name') && !!document.elementFromPoint(box.left + 5, box.top + 5)?.closest('#m-net-status');
    }), 'with no room name, it says so where you can see it');
    const room = `smoke-${Math.random().toString(36).slice(2, 8)}`;
    await page.fill('#m-room', room);
    await page.tap('#m-start');
    if (stale) {
      // The page fetches itself again, and the new one has a file that exists.
      missing = false;
      await page.waitForURL(/host=/, { timeout: 8000 }).catch(() => {});
      await page.waitForFunction(() => document.getElementById('m-room')?.value, null, { timeout: 15000 }).catch(() => {});
      check(await page.inputValue('#m-room') === room, 'an out-of-date page reloads and keeps the room name');
      await page.screenshot({ path: `${OUT}/6-updated.png` });
      await page.tap('#m-start');
    }
    // Hosting opens the room first: the link to send, and the button that starts it.
    const opened = await page.waitForSelector('.room-start', { timeout: 15000 }).then(() => true, () => false);
    check(opened, `hosting opens the room${stale ? ' after an update' : ''}`);
    check(await page.evaluate(() => !window.game.running), 'nothing starts until the host says so');
    await page.tap('.room-share');
    check((await page.evaluate(() => window.__shared?.text ?? '')).endsWith(`?join=${room}`), 'the link can be sent from the room');
    await page.evaluate(() => { window.__shared = null; });
    await page.screenshot({ path: `${OUT}/9-room.png` });
    check(await page.evaluate(() => {
      const box = document.querySelector('.room-start').getBoundingClientRect();
      return box.top >= 0 && box.bottom <= innerHeight || document.querySelector('#join').scrollHeight > innerHeight;
    }), 'the start button can be reached on a phone held sideways');
    await page.tap('.room-start');
    const started = await page.waitForFunction(() => window.game?.running, null, { timeout: 15000 }).then(() => true, () => false);
    check(started, `starting from the room starts the fight${stale ? ' after an update' : ''}`);
    await page.tap('.t-invite');
    check((await page.evaluate(() => window.__shared?.text ?? '')).endsWith(`?join=${room}`), 'the link can be sent from inside the match');
    await page.screenshot({ path: `${OUT}/10-hosting.png` });
    await phone.close();
  }
  await browser.close();
} finally {
  try { process.kill(-server.pid); } catch { /* gone */ }
}
console.log(problems.length ? `\nhost smoke FAILED:\n  ${problems.join('\n  ')}` : '\nhost smoke passed');
process.exit(problems.length ? 1 : 0);
