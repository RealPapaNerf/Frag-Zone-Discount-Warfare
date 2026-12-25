import test from 'node:test';
import assert from 'node:assert/strict';
import { content } from './helpers.mjs';
import { World } from '../src/engine/sim/World.js';
import { overlaps } from '../src/engine/math/aabb.js';
import { playerBox } from '../src/engine/sim/movement.js';

const EAST = -Math.PI / 2;

function yard() {
  const world = new World({ content, mapId: 'old_yard', modeId: 'deathmatch', seed: 1 });
  const add = (id) => world.addActor({ id, name: id, characterId: 'grunt', loadout: ['rifle'] });
  const kid = add('kid'), other = add('other');
  const seat = world.arena.swings[0].pivot;
  Object.assign(kid.position, { x: seat.x + 1, y: 0.05, z: seat.z });
  Object.assign(other.position, { x: 30, y: 0.05, z: 10 });
  const go = (id, input = {}, ticks = 1) => {
    for (let i = 0; i < ticks; i++) {
      world.setCommand(id, { forward: 0, strafe: 0, yaw: EAST, pitch: 0, ...input });
      world.step();
    }
  };
  return { world, kid, other, seat, go };
}

test('nothing is in the way of anybody swinging', () => {
  const { world, kid } = yard();
  for (const { pivot, length } of world.arena.swings) {
    for (let angle = -1.45; angle <= 1.45; angle += 0.05) {
      const box = playerBox({
        x: pivot.x + Math.sin(angle) * length, y: pivot.y - Math.cos(angle) * length - 0.5, z: pivot.z,
      }, kid.hitbox);
      for (const brush of world.arena.query(box)) assert.ok(!overlaps(box, brush.box), `blocked at ${angle.toFixed(2)}`);
    }
  }
});

test('pushing builds height, and jumping throws you across the map', () => {
  const { world, kid, go } = yard();
  go('kid', { use: true });
  assert.ok(world.swings.of('kid'));
  go('kid', { forward: 1 }, 60);
  const early = world.snapshot().swings[0].power;
  go('kid', { forward: 1 }, 300);
  assert.ok(world.snapshot().swings[0].power > early + 0.3, 'it builds');
  assert.ok(Math.abs(world.snapshot().swings[0].angle) <= 1.41, 'and never goes over the top');
  const from = kid.position.x;
  go('kid', { jump: true });
  assert.equal(world.swings.of('kid'), null);
  for (let i = 0; i < 300 && !kid.grounded; i++) go('kid');
  assert.ok(kid.position.x - from > 40, `went ${kid.position.x - from} m`);
  assert.equal(world.snapshot().swings[0].by, null);
});

test('one to a swing, and you can always get off', () => {
  const { world, kid, other, seat, go } = yard();
  go('kid', { use: true });
  Object.assign(other.position, { x: seat.x + 0.8, y: 0.05, z: seat.z });
  go('other', { use: true });
  assert.notEqual(world.swings.of('other'), world.swings.of('kid'));
  go('kid');
  go('kid', { use: true });
  assert.equal(world.swings.of('kid'), null);
  go('kid', {}, 5);
  go('kid', { use: true });
  assert.ok(world.swings.of('kid'));
  world.killActor(kid, { attacker: null });
  assert.equal(world.swings.of('kid'), null, 'a body does not hold the seat');
  world.removeActor('other');
  assert.ok(world.swings.swings.every((s) => s.rider === null));
});

test('a held jump does not throw you off as you get on', () => {
  const { world, go } = yard();
  go('kid', { use: true, jump: true });
  go('kid', { jump: true }, 10);
  assert.ok(world.swings.of('kid'));
});

test('landing on somebody at speed takes them out, once, and gets the credit', () => {
  const { world, kid, other, go } = yard();
  go('other', {}, 60); // past spawn protection
  go('kid', { use: true });
  go('kid', { forward: 1 }, 400);
  go('kid', { jump: true, pitch: -0.5 });
  // Whoever is in the flight path gets it.
  for (let i = 0; i < 6; i++) go('kid', { pitch: -0.5 });
  const v = kid.velocity;
  Object.assign(other.position, { x: kid.position.x + v.x * 0.1, y: kid.position.y, z: kid.position.z });
  go('kid', { pitch: -0.5 }, 12);
  assert.equal(other.alive, false);
  assert.equal(kid.kills, 1);
  assert.equal(world.match.killFeed.at(-1).cause, 'slam');
  assert.ok(kid.alive);
});

test('walking into somebody is still just walking into somebody', () => {
  const { kid, other, go } = yard();
  Object.assign(other.position, { x: kid.position.x + 1, y: 0.05, z: kid.position.z });
  go('kid', { forward: 1 }, 60);
  assert.equal(other.health, other.maxHealth);
});
