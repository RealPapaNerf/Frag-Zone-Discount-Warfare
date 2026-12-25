import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/engine/sim/World.js';
import { Bot } from '../src/engine/ai/Bot.js';
import { Rng } from '../src/engine/core/Rng.js';
import { content, placeActor, stepFor } from './helpers.mjs';

const make = (players = 4, bots = false) => {
  const world = new World({ content, mapId: 'old_yard', modeId: 'mom_comes_home', seed: 5 });
  for (let i = 0; i < players; i++) {
    world.addActor({ id: `p${i}`, name: `P${i}`, characterId: 'grunt', loadout: ['rifle'], isBot: bots });
    if (bots) world.attachController(`p${i}`, new Bot({ profile: content.bots.normal, rng: new Rng(i + 1), name: `P${i}` }));
  }
  return world;
};
const arrive = (world) => { world.mom.endsAt = world.time; world.step(); };
const at = (world, id, p) => placeActor(world, world.actorById(id), p[0], p[1] + 0.02, p[2]);
const spot = (world, i = 0) => world.mom.chores[i].def.spots[0];
const stash = (world, i) => { const p = world.mom.stashes[i].pos; return [p.x, p.y, p.z]; };

test('there is one chore fewer than there are players', () => {
  for (const n of [2, 4, 8]) {
    const world = make(n);
    arrive(world);
    assert.equal(world.mom.phase, 'warning');
    assert.equal(world.mom.chores.length, n - 1);
  }
});

test('a hiding place holds one kit, and whoever opens it first keeps it', () => {
  const world = make();
  arrive(world);
  const [a, b] = [at(world, 'p0', stash(world, 0)), at(world, 'p1', stash(world, 0))];
  a.ammo.rifle = 17;
  assert.equal(world.tryUse(a).kind, 'stash');
  assert.deepEqual(a.loadout, []);
  assert.notEqual(world.tryUse(b)?.kind, 'stash');
  world.mom.phase = 'scramble';
  b.loadout = [];
  assert.equal(world.tryUse(b).kind, 'unstash');
  assert.deepEqual(b.loadout, ['rifle']);
  assert.equal(b.ammo.rifle, 17);
});

test('a chore has one owner and pays out when it is finished', () => {
  const world = make();
  arrive(world);
  const chore = world.mom.chores[0];
  const a = at(world, 'p0', spot(world));
  a.loadout = [];
  assert.equal(world.tryUse(a).kind, 'chore');
  const b = at(world, 'p1', spot(world));
  b.loadout = [];
  assert.equal(world.tryUse(b), null);
  world.mom.endsAt = Infinity;
  for (const s of chore.def.spots) { at(world, 'p0', s); stepFor(world, chore.def.secPerSpot + 0.1); }
  assert.equal(chore.done, true);
  assert.equal(a.score, chore.def.points);
});

test('she grounds the armed and the idle, and leaves the busy alone', () => {
  const world = make();
  arrive(world);
  world.mom.phase = 'home';
  world.mom.endsAt = Infinity;
  const { x, y, z } = world.nav.byId.get('living_e').pos;
  const armed = at(world, 'p0', [x, y, z]);
  const idle = at(world, 'p1', [x, y, z]);
  const busy = at(world, 'p2', [x, y, z]);
  at(world, 'p3', [35, 0, 28]);
  idle.loadout = []; busy.loadout = [];
  world.mom.chores[0].by = 'p2';
  world.mom.chores[0].def = { ...world.mom.chores[0].def, spots: [[x, y, z]] };
  world.mom.pos = { x: x - 1, y, z };
  world.mom.path = [];
  world.step();
  assert.deepEqual([...world.mom.grounded.keys()].sort(), ['p0', 'p1']);
  assert.deepEqual(armed.loadout, []);
});

test('grounded means hauling every log before you are armed again', () => {
  const world = make();
  world.mom.phase = 'gone';
  const a = world.actorById('p0');
  world.mom.ground(a, 'armed');
  world.respawn(a);
  assert.deepEqual(a.loadout, [], 'dying is not a way out of it');
  const { spots, secPerSpot } = world.mom.penance;
  for (const s of spots) { at(world, 'p0', s); stepFor(world, secPerSpot + 0.1); }
  assert.equal(world.mom.grounded.size, 0);
  assert.deepEqual(a.loadout, ['rifle']);
});

test('firing while she is home is heard anywhere', () => {
  const world = make();
  world.mom.phase = 'home';
  world.mom.endsAt = Infinity;
  world.mom.pos = { x: 0, y: 0.5, z: 0 };
  at(world, 'p0', [35, 0, 28]);
  world.setCommand('p0', { fire: true });
  stepFor(world, 0.5);
  assert.ok(world.mom.grounded.has('p0'));
});

test('bots hide their weapons, do the chores, and arm themselves again', () => {
  const world = make(6, true);
  stepFor(world, 3);
  arrive(world);
  stepFor(world, 40);
  assert.equal(world.mom.phase, 'home');
  assert.ok(world.mom.stashes.filter((s) => s.kit).length >= 2, 'bots hid weapons');
  assert.ok(world.mom.chores.filter((c) => c.by).length >= 3, 'bots took chores');
  stepFor(world, 110);
  assert.equal(world.mom.phase, 'gone');
  assert.ok(world.actors.filter((a) => a.loadout.length).length >= 4, 'most are armed again');
});

/** Push a player in a straight line at a spot and say how close they got. */
function walk(world, from, to) {
  const player = world.actorById('p') ?? world.addActor({ id: 'p', name: 'P', characterId: 'grunt', loadout: ['rifle'] });
  Object.assign(player.position, { x: from.x, y: from.y + 0.01, z: from.z });
  Object.assign(player.velocity, { x: 0, y: 0, z: 0 });
  player.grounded = true;
  let best = Infinity;
  for (let i = 0; i < 200 && best > 0.5; i++) {
    const dx = to.x - player.position.x, dz = to.z - player.position.z;
    best = Math.min(best, Math.hypot(dx, dz));
    world.setCommand('p', { forward: 1, strafe: 0, yaw: Math.atan2(-dx, -dz), pitch: 0 });
    world.step();
  }
  return best;
}

test('you can walk in and out of both sheds, off-centre, and out of every ladder shaft', () => {
  const world = new World({ content, mapId: 'old_yard', modeId: 'deathmatch', seed: 1 });
  const at = (id) => world.nav.byId.get(id).pos;
  for (const shed of ['shedA', 'shedB']) {
    for (const off of [-0.45, 0, 0.45]) {
      const [out, inside] = [`${shed}_out`, `${shed}_in`].map((id) => ({ ...at(id), x: at(id).x + off }));
      assert.ok(walk(world, out, inside) <= 0.5, `into ${shed}, ${off} off centre`);
      assert.ok(walk(world, inside, out) <= 0.5, `out of ${shed}, ${off} off centre`);
    }
  }
  for (const foot of ['shedA_down', 'shedB_down', 'well_down']) {
    const node = world.nav.byId.get(foot);
    for (const edge of world.nav.edges[node.index]) {
      const next = world.nav.nodes[edge.to];
      if (Math.abs(next.pos.y - node.pos.y) > 1) continue;
      assert.ok(walk(world, node.pos, next.pos) <= 0.5, `${foot} to ${next.id}`);
    }
  }
});

test('bots can use every ladder, both ways', () => {
  for (const [low, high] of [['well_down', 'well_up'], ['shedA_down', 'shedA_in'], ['shedB_down', 'shedB_in'], ['fort_low', 'fort_top']]) {
    for (const [from, to] of [[low, high], [high, low]]) {
      const world = new World({ content, mapId: 'old_yard', modeId: 'deathmatch', seed: 1 });
      const bot = world.addActor({ id: 'b', name: 'B', characterId: 'grunt', loadout: ['rifle'], isBot: true });
      world.attachController('b', new Bot({ profile: content.bots.normal, rng: new Rng(3), name: 'B' }));
      const goal = world.nav.byId.get(to);
      world.nav.randomNode = () => goal;
      Object.assign(bot.position, world.nav.byId.get(from).pos);
      let there = false;
      for (let i = 0; i < 720 && !there; i++) {
        world.step();
        there = Math.abs(bot.position.y - goal.pos.y) < 0.6
          && Math.hypot(bot.position.x - goal.pos.x, bot.position.z - goal.pos.z) < 2.6;
      }
      assert.ok(there, `${from} to ${to}: ended at ${JSON.stringify(bot.position)}`);
    }
  }
});

test('a ladder carries you up the well and crouching brings you down', () => {
  const world = make(1);
  const a = at(world, 'p0', [-2.6, -4.2, -19.1]);
  world.setCommand('p0', { forward: 1, yaw: Math.PI, pitch: 0 });
  stepFor(world, 3);
  assert.ok(a.position.y >= -0.1, `climbed out, at ${a.position.y}`);
  at(world, 'p0', [-2.6, 0, -19.1]);
  world.setCommand('p0', { crouch: true });
  stepFor(world, 1.5);
  assert.ok(a.position.y < -4, `climbed down, at ${a.position.y}`);
});

test('jumping on a trampoline sends you higher, and higher again', () => {
  const pad = content.maps.old_yard.jumpPads[0];
  const bounce = (press) => {
    const world = new World({ content, mapId: 'old_yard', modeId: 'deathmatch', seed: 1 });
    const kid = world.addActor({ id: 'p', name: 'P', characterId: 'grunt', loadout: ['rifle'] });
    Object.assign(kid.position, { x: pad.pos[0], y: 2, z: pad.pos[2] });
    const peaks = [];
    for (let i = 0; i < 480; i++) {
      const before = kid.velocity.y;
      world.setCommand('p', { forward: 0, strafe: 0, yaw: 0, pitch: 0, jump: press(kid) });
      world.step();
      if (before > 0 && kid.velocity.y <= 0) peaks.push(kid.position.y);
    }
    return peaks;
  };
  const idle = bounce(() => false);
  assert.ok(Math.max(...idle) < 6.5, 'just bouncing is what it always was');
  const held = bounce(() => true);
  assert.ok(held[0] > idle[0] + 2.5, `first jump ${held[0]} against ${idle[0]}`);
  assert.ok(held[2] > held[0] + 1.5, 'and it builds');
  // A tap a little early, or a little late, still counts.
  for (const [when, press] of [
    ['early', (k) => k.velocity.y < 0 && k.position.y > 2.4 && k.position.y < 2.8],
    ['late', (k) => k.velocity.y > 0 && k.position.y > 1.8 && k.position.y < 2.3],
  ]) assert.ok(Math.max(...bounce(press)) > idle[0] + 2.5, `${when} tap`);
});
