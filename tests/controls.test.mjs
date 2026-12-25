import test from 'node:test';
import assert from 'node:assert/strict';
import { content } from './helpers.mjs';
import { LocalHost } from '../src/client/LocalHost.js';
import { BUTTONS, bindKey, cleanControls, defaultLayout, isHidden, placeButton, spotAt } from '../src/client/controls.js';
import { AutoFire, enemyUnderCrosshair } from '../src/client/AutoFire.js';
import { mergeCommand, markTaken } from '../src/engine/net/commands.js';
import { renderSuburban, SUBURBAN_SEC } from '../src/client/suburban.js';

const SCREENS = { phone: [844, 390], small: [667, 375], tablet: [1024, 768] };

test('no two buttons overlap by default, on a phone or a tablet', () => {
  for (const [screen, [w, h]] of Object.entries(SCREENS)) {
    const layout = defaultLayout();
    const placed = Object.keys(BUTTONS).filter((id) => id !== 'weapons')
      .map((id) => ({ id, ...placeButton(id, layout[id], w, h) }));
    for (const a of placed) {
      for (const b of placed) {
        if (a.id >= b.id) continue;
        const gap = Math.hypot(a.x - b.x, a.y - b.y) - (a.size + b.size) / 2;
        assert.ok(gap > 0, `${screen}: ${a.id} overlaps ${b.id} by ${-gap.toFixed(1)}px`);
      }
    }
  }
});

test('nothing covers the crosshair, and there is always a way to shoot', () => {
  const layout = defaultLayout();
  for (const [screen, [w, h]] of Object.entries(SCREENS)) {
    for (const id of Object.keys(BUTTONS)) {
      const { x, y, size } = placeButton(id, layout[id], w, h);
      assert.ok(Math.hypot(x - w / 2, y - h / 2) > size / 2 + 20, `${screen}: ${id} covers the crosshair`);
    }
  }
  const c = cleanControls({});
  assert.ok(isHidden('fire', c) && isHidden('fireLeft', c));
  assert.equal(isHidden('fireLeft', { ...c, autoFire: 'off' }), false);
});

test('nothing sits where the looking thumb goes', () => {
  const [w, h] = SCREENS.phone;
  const layout = defaultLayout();
  for (const id of Object.keys(BUTTONS)) {
    if (layout[id].hidden || id === 'swap') continue;
    const { x, y, size } = placeButton(id, layout[id], w, h);
    const inside = x + size / 2 > w - 0.47 * h && y + size / 2 > h * 0.56;
    assert.ok(!inside, `${id} is in the thumb's way`);
  }
});

test('a dragged button stays where it was put, and stays on the screen', () => {
  const [w, h] = SCREENS.phone;
  const spot = spotAt(defaultLayout().jump, 600, 200, w, h);
  const at = placeButton('jump', spot, w, h);
  assert.ok(Math.abs(at.x - 600) < 0.01 && Math.abs(at.y - 200) < 0.01);
  const lost = placeButton('jump', { ...spot, x: -50, y: 300 }, w, h);
  assert.ok(lost.x + lost.size / 2 <= w && lost.y - lost.size / 2 >= 0);
});

test('saved controls are cleaned, and the way out cannot be hidden', () => {
  const c = cleanControls({
    touch: 'fast', volume: 9, autoFire: 'constructor', keys: { jump: 5 },
    layout: { pause: { hidden: true }, fire: { hidden: true, scale: 50 }, nonsense: {} },
  });
  assert.equal(c.touch, 1);
  assert.equal(c.volume, 1);
  assert.equal(c.autoFire, 'always');
  assert.deepEqual(c.keys.jump, ['Space']);
  assert.equal(c.layout.pause.hidden, false);
  assert.equal(c.layout.fire.hidden, true);
  assert.equal(c.layout.fire.scale, 2);
  assert.ok(!('nonsense' in c.layout));
});

test('an old saved layout picks up the new places, except where it was changed', () => {
  const old = { edge: 'r', scale: 1, alpha: 0.8, hidden: false };
  const layout = { fire: { ...old, x: 31, y: 35 }, aim: { ...old, x: 12, y: 48 }, lethal: { ...old, x: 70, y: 60 } };
  const c = cleanControls({ layout });
  assert.equal(c.layout.fire.hidden, true);
  assert.equal(c.layout.aim.x, BUTTONS.aim.x);
  assert.equal(c.layout.lethal.x, 70, 'moved by hand, so left alone');
  const second = cleanControls({ layoutVersion: 2, layout: { jump: { ...old, x: 11, y: 28 }, crouch: { ...old, x: 26, y: 12, scale: 1.5 } } });
  assert.equal(second.layout.jump.x, BUTTONS.jump.x);
  assert.equal(second.layout.crouch.x, 26, 'resized by hand, so left alone');
  // Asking for the fire button back has to survive the next load.
  c.layout.fire.hidden = false;
  assert.equal(cleanControls(c).layout.fire.hidden, false);
});

test('a key does one thing', () => {
  const keys = bindKey(cleanControls({}).keys, 'jump', 'KeyE');
  assert.deepEqual(keys.jump, ['KeyE']);
  assert.deepEqual(keys.use, []);
});

test('a tap that lands between two ticks still counts, exactly once', () => {
  const host = new LocalHost({
    content, mapId: 'blockout_arena', modeId: 'deathmatch', characterId: 'grunt', botProfileId: 'normal',
    botCount: 0, mutatorIds: [], loadout: ['rifle', 'axe', 'shotgun'], playerName: 'P', seed: 1,
  });
  const idle = { forward: 0, strafe: 0, yaw: 0, pitch: 0, weaponSlot: null, switchDelta: 0 };
  const held = () => host.snapshot().actors[0].weapon;
  host.update(1 / 60);
  // A 240 Hz screen: the press is one frame, and no tick happens during it.
  host.sendCommand({ ...idle, switchDelta: 1 });
  host.update(1 / 240);
  for (let i = 0; i < 12; i++) { host.sendCommand({ ...idle }); host.update(1 / 240); }
  assert.equal(held(), 'axe');
});

test('a command that was acted on is not carried forward', () => {
  const first = { fire: true, switchDelta: 1, weaponSlot: 2 };
  markTaken(first);
  assert.equal(mergeCommand(first, { fire: false, switchDelta: 0, weaponSlot: null }).fire, false);
  assert.equal(mergeCommand({ fire: true }, { fire: false }).fire, true);
});

const rifle = content.weapons.rifle;
function scene({ wall = false, weapon = rifle, ...enemy } = {}) {
  return {
    snapshot: { actors: [
      { id: 'me', alive: true, team: null, pos: { x: 0, y: 0, z: 0 } },
      { id: 'them', alive: true, team: null, characterId: 'grunt', pos: { x: 0, y: 0, z: -12 }, ...enemy },
    ] },
    localId: 'me', weapon, eye: { x: 0, y: 1.6, z: 0 }, yaw: 0, pitch: 0, characters: content.characters,
    arena: { raycast: () => (wall ? { t: 4 } : null) },
  };
}

test('auto-fire sees who is under the crosshair, and nobody else', () => {
  assert.equal(enemyUnderCrosshair(scene())?.id, 'them');
  assert.equal(enemyUnderCrosshair({ ...scene(), yaw: 0.2 }), null, 'aiming beside them');
  assert.equal(enemyUnderCrosshair(scene({ wall: true })), null, 'behind a wall');
  assert.equal(enemyUnderCrosshair(scene({ alive: false })), null, 'dead');
  const team = scene({ team: 'red' });
  team.snapshot.actors[0].team = 'red';
  assert.equal(enemyUnderCrosshair(team), null, 'on your side');
  assert.equal(enemyUnderCrosshair(scene({ weapon: content.weapons.wrench })), null, 'out of a wrench’s reach');
  assert.equal(enemyUnderCrosshair(scene({ weapon: content.weapons.rocket_launcher, pos: { x: 0, y: 0, z: -3 } })), null,
    'a rocket at arm’s length');
});

test('auto-fire holds an automatic, taps a semi-automatic, and winds up a charge', () => {
  const run = (weapon, charge = () => 0) => {
    const trigger = new AutoFire();
    return Array.from({ length: 60 }, (_, i) => trigger.step(1 / 60, true, weapon, charge(i)));
  };
  assert.ok(run(rifle).every(Boolean));
  const semi = run(content.weapons.shotgun);
  assert.ok(semi.filter((v, i) => v && !semi[i - 1]).length >= 5, 'several separate pulls');
  const wound = run(content.weapons.railgun, (i) => (i < 30 ? i / 30 : i === 30 ? 1 : 0));
  assert.ok(wound.slice(0, 30).every(Boolean) && !wound[30] && wound[59]);
  const trigger = new AutoFire();
  trigger.step(1 / 60, true, rifle);
  for (let i = 0; i < 12; i++) trigger.step(1 / 60, false, rifle);
  assert.equal(trigger.step(1 / 60, false, rifle), false, 'lets go once they are gone');
});

test('the Suburban arrives, idles, backfires and shuts its door, without clipping', () => {
  const rate = 11025;
  const s = renderSuburban(rate);
  assert.equal(s.length, SUBURBAN_SEC * rate);
  assert.ok(s.every((v) => Number.isFinite(v) && Math.abs(v) <= 0.93));
  const loud = (from, to) => Math.sqrt(s.slice(from * rate, to * rate).reduce((a, v) => a + v * v, 0) / ((to - from) * rate));
  assert.ok(loud(3, 5) > loud(0, 1) * 2, 'gets closer');
  assert.ok(loud(10, 10.4) < loud(6, 8) * 0.1, 'engine stops');
  assert.ok(loud(11.3, 11.6) > loud(10, 10.4) * 5, 'door');
});
