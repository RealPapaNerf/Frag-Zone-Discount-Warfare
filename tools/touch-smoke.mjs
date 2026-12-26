/**
 * Plays the game with thumbs: an emulated phone, real multi-touch, and checks
 * that each control reaches the simulation. Uses the machine's own GPU.
 *
 *   node tools/touch-smoke.mjs
 */
import { chromium, devices } from 'playwright';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';

const OUT = 'tmp/touch';
const PORT = 4181;
mkdirSync(OUT, { recursive: true });
const exe = ['/usr/bin/chromium', '/usr/bin/google-chrome'].find(existsSync);
const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { detached: true, stdio: 'ignore' });
const problems = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) problems.push(what); };

try {
  await new Promise((r) => setTimeout(r, 2500));
  const browser = await chromium.launch({
    ...(exe ? { executablePath: exe } : {}),
    args: ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu'],
  });
  const phone = await browser.newContext({ ...devices['Pixel 7 landscape'], viewport: { width: 844, height: 390 } });
  const page = await phone.newPage();
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  // Desktop Chromium has no share sheet, so lend it one before the lobby is built.
  await page.addInitScript(() => { navigator.share = async (data) => { window.__shared = data; }; });
  await page.goto(`http://localhost:${PORT}/?library=off`);
  await page.waitForSelector('#splash', { state: 'visible', timeout: 8000 }).catch(() => {});
  await page.tap('#splash').catch(() => {});
  await page.waitForSelector('#m-start');
  await page.screenshot({ path: `${OUT}/0-lobby.png` });

  // --- the invite link, with the modern clipboard refused and then the old one
  await phone.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.tap('#m-mode-seg [data-net=host]');
  check(/\?join=[a-z]+-[a-z]+-\d+$/.test(await page.textContent('#m-invite-url')), 'hosting gives you a room without typing one');
  await page.fill('#m-room', 'Garden Night');
  const link = await page.textContent('#m-invite-url');
  for (const refused of ['clipboard', 'execCommand']) {
    await page.evaluate((which) => {
      document.execCommand = which === 'execCommand' ? () => false : Document.prototype.execCommand;
      const real = window.__write ??= navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = which === 'clipboard' ? () => Promise.reject(new Error('no')) : real;
      return real('something else');
    }, refused);
    await page.tap('#m-invite-copy');
    await page.waitForTimeout(150);
    const got = await page.evaluate(() => navigator.clipboard.readText());
    check(got === link && link.endsWith('?join=garden-night'), `invite link copies with ${refused} refused`);
  }
  await page.tap('#m-invite-share');
  check((await page.evaluate(() => window.__shared?.text ?? '')).endsWith(link), 'share hands over the link');
  await page.screenshot({ path: `${OUT}/5-invite.png` });
  await page.tap('#m-mode-seg [data-net=solo]');

  // --- the CONTROLS screen and the layout editor
  await page.tap('#m-controls');
  await page.screenshot({ path: `${OUT}/1-controls.png` });
  await page.tap('#c-layout');
  const cdp = await phone.newCDPSession(page);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: points.map(([x, y], id) => ({ x, y, id })),
  });
  const centre = async (id) => {
    const b = await page.locator(`[data-t=${id}]`).boundingBox();
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  const [jx, jy] = await centre('jump');
  await touch('touchStart', [[jx, jy]]);
  await touch('touchMove', [[jx + 20, jy + 40]]);
  await touch('touchMove', [[jx + 40, jy + 80]]);
  await touch('touchEnd', []);
  await page.screenshot({ path: `${OUT}/2-editor.png` });
  await page.tap('[data-do=confirm]');
  await page.tap('#c-done');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('fragzone.controls')).layout.jump);
  check(Math.abs(saved.x - 43.5 + 40 / 3.9) < 1, `dragged jump button is saved (${saved.x.toFixed(1)} in from the edge)`);

  await page.evaluate(() => { const g = window.game; localStorage.removeItem('fragzone.controls'); g.setControls({ ...g.input.controls, layout: { ...g.input.controls.layout, jump: { ...g.input.controls.layout.jump, x: 43.5, y: 56.5 } } }); });

  // --- a match
  await page.selectOption('#m-mode', 'mom_comes_home');
  await page.tap('#m-start');
  await page.waitForFunction(() => window.game?.snapshot?.time > 0.5, { timeout: 30000 });
  const me = () => page.evaluate(() => {
    const a = window.game.snapshot.actors.find((x) => x.id === window.game.host.localActorId);
    return { ...a, look: window.game.input.yaw, ctx: window.game.sound.ctx?.state };
  });
  await page.evaluate(() => {
    const { world } = window.game.host;
    // Only the two of us, out on the lawn, and nobody shooting back.
    // Without a last order to carry out, too, or they run off with it.
    for (const a of world.actors) {
      if (!a.isBot) continue;
      world.controllers.delete(a.id);
      world.commands.delete(a.id);
      Object.assign(a.velocity, { x: 0, y: 0, z: 0 });
    }
    const [player, bot] = [world.actorById('player'), world.actors.find((a) => a.isBot)];
    world.actors.filter((a) => a.isBot && a !== bot).forEach((a, i) => Object.assign(a.position, { x: 20 + i * 2, y: 0.1, z: 24 }));
    const put = (a, x, z) => { Object.assign(a.position, { x, y: 0.1, z }); Object.assign(a.prevPosition, a.position); };
    put(player, -4, 22); put(bot, -4, 12);
    bot.spawnProtectUntil = 0;
    window.__bot = bot;
    window.game.input.setLook(1.2, 0);
  });
  await page.waitForTimeout(300);
  const manual = () => page.locator('[data-t=fireLeft]').isVisible();
  check(!(await manual()) && await page.locator('[data-t=fire]').isHidden(), 'no fire buttons while auto-fire does it');
  await page.evaluate(() => window.game.setControls({ ...window.game.input.controls, autoFire: 'off' }));
  check(await manual(), 'turning auto-fire off brings one back');
  await page.evaluate(() => window.game.setControls({ ...window.game.input.controls, autoFire: 'always' }));
  const before = await me();
  check(before.ctx === 'running', 'sound is allowed to play');
  const [sx, sy] = await centre('stick');
  await touch('touchStart', [[sx, sy], [520, 170]]);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [[sx, sy - i * 6], [520 + i * 5, 170]]); await page.waitForTimeout(30); }
  const during = await me();
  await touch('touchEnd', []);
  check(Math.hypot(during.pos.x - before.pos.x, during.pos.z - before.pos.z) > 0.6, 'stick walks');
  check(Math.abs(during.look - before.look) > 0.1, 'the other thumb looks at the same time');

  const [nx, ny] = await centre('swap');
  await page.touchscreen.tap(nx, ny);
  await page.waitForTimeout(150);
  check((await me()).weapon !== during.weapon, 'swap changes weapon');
  await page.locator('[data-slot="0"]').tap({ force: true });
  await page.waitForTimeout(150);
  check((await me()).weapon === during.loadout[0], 'tapping a card picks it');
  await page.touchscreen.tap(...await centre('jump'));
  await page.waitForTimeout(80);
  check((await me()).pos.y > 0.1, 'jump jumps');
  await page.waitForTimeout(700);

  // --- auto-fire: nothing until the crosshair is on them, then no finger needed
  const aimAt = (off) => page.evaluate((offset) => {
    const w = window.game.host.world, p = w.actorById('player'), b = window.__bot;
    Object.assign(p.position, { x: -4, y: 0, z: 22 }); Object.assign(b.position, { x: -4, y: 0, z: 12 });
    b.health = 100;
    window.game.input.setLook(offset, -0.06);
  }, off);
  await aimAt(0.5);
  await page.waitForTimeout(600);
  const idle = await me();
  check(await page.evaluate(() => window.__bot.health) === 100, 'auto-fire waits while nobody is under the crosshair');
  await aimAt(0);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/3-match.png` });
  check((await me()).mag < idle.mag && await page.evaluate(() => window.__bot.health < 100), 'auto-fire shoots them');
  await page.touchscreen.tap(...await centre('aim'));
  await aimAt(0.5);
  await page.waitForTimeout(150);
  check((await me()).aiming, 'aim stays on after a tap');

  // --- losing your gun while looking down it, and the stairs to the laundry
  await page.evaluate(() => { const a = window.game.host.world.actorById('player'); window.__kit = a.loadout; a.loadout = []; });
  await page.waitForTimeout(700);
  check(await page.evaluate(() => !window.game.input.aiming && window.game.renderer.camera.fov > 85), 'losing your gun lets go of Aim');
  check(await page.locator('[data-t=aim]').isHidden(), 'no Aim button without a gun');
  const climb = await page.evaluate(async () => {
    const { game } = window;
    const p = game.host.world.actorById('player');
    const [from, to] = ['stairs_low', 'stairs_top'].map((id) => game.host.world.nav.byId.get(id).pos);
    Object.assign(p.position, from); Object.assign(p.velocity, { x: 0, y: 0, z: 0 });
    await new Promise((r) => setTimeout(r, 400));
    game.input.setLook(Math.atan2(-(to.x - from.x), -(to.z - from.z)), 0);
    game.input.pad.forward = 1;
    let eye = game.renderer.camera.position.y, body = p.position.y, eyeMax = 0, bodyMax = 0;
    for (let i = 0; i < 70; i++) {
      await new Promise(requestAnimationFrame);
      eyeMax = Math.max(eyeMax, Math.abs(game.renderer.camera.position.y - eye)); eye = game.renderer.camera.position.y;
      bodyMax = Math.max(bodyMax, Math.abs(p.position.y - body)); body = p.position.y;
    }
    game.input.pad.forward = 0;
    p.loadout = window.__kit;
    return { eyeMax, bodyMax, climbed: body - from.y };
  });
  check(climb.climbed > 2 && climb.eyeMax < climb.bodyMax * 0.65,
    `stairs are smooth (climbed ${climb.climbed.toFixed(1)} m, biggest jolt ${climb.eyeMax.toFixed(2)} m, was ${climb.bodyMax.toFixed(2)})`);

  // --- the swings, all by thumb
  await page.evaluate(() => {
    const { game } = window;
    const p = game.host.world.actorById('player'), { pivot } = game.host.world.arena.swings[0];
    Object.assign(p.position, { x: pivot.x - 1.2, y: 0.05, z: pivot.z }); Object.assign(p.velocity, { x: 0, y: 0, z: 0 });
    game.input.setLook(-Math.PI / 2, 0);
  });
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${OUT}/7-swing-prompt.png` });
  check(/get on the swing/.test(await page.textContent('#mom-prompt.show').catch(() => '')), 'the swing says you can get on');
  await page.touchscreen.tap(...await centre('use'));
  await page.waitForTimeout(150);
  check(await page.evaluate(() => window.game.snapshot.swings[0].by === 'player'), 'Use gets you on the swing');
  const [px, py] = await centre('stick');
  await touch('touchStart', [[px, py]]);
  await touch('touchMove', [[px, py - 40]]);
  await page.waitForFunction(() => window.game.snapshot.swings[0].power > 0.95, null, { timeout: 9000 }).catch(() => {});
  await page.waitForFunction(() => window.game.snapshot.swings[0].angle < -0.9, null, { timeout: 5000, polling: 'raf' }).catch(() => {});
  await page.screenshot({ path: `${OUT}/8-swinging.png` });
  await page.waitForFunction(() => { const s = window.game.snapshot.swings[0]; return s.angle > 0.2 && s.angle < 0.7; }, null, { timeout: 5000, polling: 'raf' }).catch(() => {});
  const leftFrom = (await me()).pos.x;
  const [ux, uy] = await centre('jump');
  await touch('touchStart', [[px, py - 40], [ux, uy]]);
  await page.waitForTimeout(80);
  await touch('touchEnd', []);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/9-flying.png` });
  await page.waitForTimeout(1500);
  const flew = (await me()).pos.x - leftFrom;
  check(flew > 25, `jumping off flies across the map (${flew.toFixed(0)} m)`);

  // --- the Suburban
  await page.evaluate(() => { window.game.host.world.mom.endsAt = 0; });
  await page.waitForTimeout(1200);
  check(await page.evaluate(() => !!window.game.sound.arrival), 'the Suburban is playing during the warning');
  await page.screenshot({ path: `${OUT}/4-warning.png` });
  await page.touchscreen.tap(...await centre('pause'));
  await page.waitForTimeout(200);
  check(await page.evaluate(() => window.game.paused && !document.getElementById('menu').hidden), 'pause opens the menu');
  await page.tap('#m-resume');
  await page.waitForTimeout(200);
  check(await page.evaluate(() => !window.game.paused && window.game.input.touchMode), 'resume goes back to thumbs');
  await browser.close();
} finally {
  try { process.kill(-server.pid); } catch { /* gone */ }
}
console.log(problems.length ? `\ntouch smoke FAILED:\n  ${problems.join('\n  ')}` : '\ntouch smoke passed');
process.exitCode = problems.length ? 1 : 0;
