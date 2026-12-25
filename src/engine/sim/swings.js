import { v3 } from '../math/vec3.js';
import { overlaps } from '../math/aabb.js';
import { applyDamage } from './damage.js';
import { playerBox } from './movement.js';

/**
 * Swings you ride. Use gets you on, pushing builds height, Jump throws you the
 * way you are looking, and landing on somebody at speed is very bad for them.
 *
 * Each is a pendulum in the X/Y plane, hanging from `pivot`. The rider is
 * placed by the pendulum rather than by moveActor, so the map has to keep the
 * arc clear: nothing here checks for walls until you let go.
 */
const REACH = 2.2;
/** A rider's feet dangle this far under the seat. */
export const FEET_BELOW_SEAT = 0.5;
const MAX_ANGLE = 1.4;
/** Holding any direction works. Pushing the way you are moving works better. */
const PUMP_HELD = 1.1;
const PUMP_TIMED = 1.9;
const DRAG = 0.05;
const DRAG_EMPTY = 0.5;

const LAUNCH_MIN = 7;
const LAUNCH_MAX = 36;
/** Up from where you are looking, so looking level still throws you high. */
const LAUNCH_LIFT = 0.7;
/** Jumping off while going the wrong way costs you some of it. */
const WRONG_WAY = 0.8;
const STEER = 1.2; // radians a second, in flight

const SLAM_SPEED = 9;
const SLAM_DAMAGE = 5; // per m/s, so a good launch is a kill
const SLAM_REACH = 0.35;

export class SwingSystem {
  constructor(world) {
    this.world = world;
    this.swings = world.arena.swings.map((def) => ({ def, angle: 0, rate: 0, rider: null, jumpReady: false }));
  }

  of(id) { return this.swings.find((s) => s.rider === id) ?? null; }

  /** @returns {object|null} what the use key did */
  tryUse(actor) {
    const riding = this.of(actor.id);
    if (riding) {
      this.release(actor.id);
      return { kind: 'swing', on: false };
    }
    let best = null, bestGap = REACH;
    for (const swing of this.swings) {
      if (swing.rider !== null) continue;
      const { pivot, length } = swing.def;
      const gap = Math.hypot(actor.position.x - pivot.x, actor.position.z - pivot.z);
      if (gap < bestGap && Math.abs(actor.position.y - (pivot.y - length)) < 1.6) { best = swing; bestGap = gap; }
    }
    if (!best) return null;
    best.rider = actor.id;
    best.jumpReady = false; // a jump already held does not throw you straight off
    actor.flying = null;
    this.#place(best, actor);
    return { kind: 'swing', on: true };
  }

  /** Off, for any reason. You keep the speed you had. */
  release(id) {
    const swing = this.of(id);
    if (swing) swing.rider = null;
  }

  /** Move a rider for one tick. False means they are not on a swing. */
  ride(actor, { wishDir, jump }, dt) {
    const swing = this.of(actor.id);
    if (!swing) return false;
    if (!jump) swing.jumpReady = true;
    else if (swing.jumpReady && this.world.rules.canJump) {
      this.#launch(swing, actor);
      return true;
    }
    const push = Math.hypot(wishDir.x, wishDir.z) > 0.1 && actor.mods.canMove ? wishDir : null;
    this.#swing(swing, push, dt);
    this.#place(swing, actor);
    return true;
  }

  /** Empty ones settle, and people in the air can steer and hit things. */
  step(dt) {
    for (const swing of this.swings) if (swing.rider === null) this.#swing(swing, null, dt);
    for (const actor of this.world.actors) if (actor.flying) this.#fly(actor, dt);
  }

  power(swing) {
    const pull = -this.world.arena.gravity / swing.def.length;
    const energy = swing.rate ** 2 / 2 + pull * (1 - Math.cos(swing.angle));
    return Math.min(1, Math.sqrt(energy / (pull * (1 - Math.cos(MAX_ANGLE)))));
  }

  snapshot() {
    return this.swings.map((s) => ({
      angle: Math.round(s.angle * 1000) / 1000, by: s.rider, power: Math.round(this.power(s) * 100) / 100,
    }));
  }

  #swing(swing, push, dt) {
    const pull = -this.world.arena.gravity / swing.def.length;
    let accel = -pull * Math.sin(swing.angle);
    if (push) {
      const way = Math.abs(swing.rate) > 0.05 ? Math.sign(swing.rate) : Math.sign(push.x) || 1;
      accel += way * (push.x * way > 0.5 ? PUMP_TIMED : PUMP_HELD);
    }
    swing.rate += accel * dt;
    swing.rate *= Math.max(0, 1 - (swing.rider === null ? DRAG_EMPTY : DRAG) * dt);
    swing.angle += swing.rate * dt;
    const power = this.power(swing);
    if (power >= 1) {
      // As high as it goes: hold the energy there instead of going over the top.
      swing.angle = Math.max(-MAX_ANGLE, Math.min(MAX_ANGLE, swing.angle));
      const left = 2 * pull * (Math.cos(swing.angle) - Math.cos(MAX_ANGLE));
      swing.rate = Math.sign(swing.rate) * Math.sqrt(Math.max(0, left));
    }
  }

  #place(swing, actor) {
    const { pivot, length } = swing.def;
    const sin = Math.sin(swing.angle), cos = Math.cos(swing.angle);
    actor.position.x = pivot.x + sin * length;
    actor.position.y = pivot.y - cos * length - FEET_BELOW_SEAT;
    actor.position.z = pivot.z;
    actor.velocity.x = cos * swing.rate * length;
    actor.velocity.y = sin * swing.rate * length;
    actor.velocity.z = 0;
    actor.grounded = false;
    actor.groundedPrev = false;
  }

  #launch(swing, actor) {
    const power = this.power(swing);
    swing.rider = null;
    const dirX = -Math.sin(actor.yaw), dirZ = -Math.cos(actor.yaw);
    const wrongWay = dirX * actor.velocity.x < -0.5;
    const speed = (LAUNCH_MIN + (LAUNCH_MAX - LAUNCH_MIN) * power) * (wrongWay ? WRONG_WAY : 1);
    const lift = Math.max(0.15, Math.min(1.1, LAUNCH_LIFT + actor.pitch));
    actor.velocity.x = dirX * Math.cos(lift) * speed;
    actor.velocity.y = Math.sin(lift) * speed;
    actor.velocity.z = dirZ * Math.cos(lift) * speed;
    actor.grounded = false;
    actor.flying = { hit: new Set() };
    this.world.events.emit('swingLaunch', { id: actor.id, power });
  }

  #fly(actor, dt) {
    if (!actor.alive || actor.grounded || actor.onLadder) { actor.flying = null; return; }
    const vel = actor.velocity;
    this.#steer(actor, dt);
    const speed = Math.hypot(vel.x, vel.y, vel.z);
    if (speed < SLAM_SPEED) return;
    playerBox(actor.position, actor.hitbox, mine);
    for (const axis of ['x', 'y', 'z']) { mine.min[axis] -= SLAM_REACH; mine.max[axis] += SLAM_REACH; }
    for (const other of this.world.actors) {
      if (other === actor || !other.alive || actor.flying.hit.has(other.id)) continue;
      if (!overlaps(mine, playerBox(other.position, other.hitbox, theirs))) continue;
      actor.flying.hit.add(other.id);
      other.velocity.x += vel.x * 0.5;
      other.velocity.z += vel.z * 0.5;
      applyDamage(this.world, other, speed * SLAM_DAMAGE, {
        attacker: actor.id, cause: 'slam', point: { ...other.position },
      });
    }
  }

  /** Turn towards where you are pushing, without gaining any speed. */
  #steer(actor, dt) {
    const cmd = this.world.commands.get(actor.id);
    if (!cmd || !(cmd.forward || cmd.strafe)) return;
    const vel = actor.velocity;
    const speed = Math.hypot(vel.x, vel.z);
    if (speed < 1) return;
    const f = cmd.forward ?? 0, s = cmd.strafe ?? 0;
    const sin = Math.sin(actor.yaw), cos = Math.cos(actor.yaw);
    const now = Math.atan2(vel.x, vel.z);
    const want = Math.atan2(-sin * f + cos * s, -cos * f - sin * s);
    const off = Math.atan2(Math.sin(want - now), Math.cos(want - now));
    if (Math.abs(off) > 2) return; // pulling back is braking, not turning round
    const next = now + Math.max(-STEER * dt, Math.min(STEER * dt, off));
    vel.x = Math.sin(next) * speed;
    vel.z = Math.cos(next) * speed;
  }
}

const mine = { min: v3(), max: v3() };
const theirs = { min: v3(), max: v3() };
