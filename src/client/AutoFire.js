import { rayAabb } from '../engine/math/aabb.js';

/**
 * Pulls the trigger when the crosshair is on somebody. It never turns your aim,
 * and it sees exactly what you do: a wall in the way means no shot. It works
 * from the snapshot, so guests get it as well as the host.
 */
const LINGER = 0.12; // keep firing across a flicker, or every strafe stutters
const PULSE = 0.07;  // a semi-automatic needs the trigger let go between shots

export function enemyUnderCrosshair({ snapshot, localId, weapon, arena, eye, yaw, pitch, characters }) {
  const me = snapshot.actors.find((a) => a.id === localId);
  if (!me?.alive || !weapon) return null;
  // Setting down a grill is a decision. Nobody wants it made for them.
  if (weapon.fire.type === 'deploy') return null;
  const reach = weapon.fire.type === 'projectile' ? 45
    : Math.min(weapon.fire.range ?? 100, weapon.fire.falloff?.endDistance ?? Infinity);
  const dir = {
    x: -Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(yaw) * Math.cos(pitch),
  };
  let best = null;
  for (const actor of snapshot.actors) {
    if (actor.id === localId || !actor.alive) continue;
    if (me.team != null && actor.team === me.team) continue;
    const { radius, height } = characters[actor.characterId]?.hitbox ?? { radius: 0.42, height: 1.78 };
    const p = actor.pos;
    const box = {
      min: { x: p.x - radius, y: p.y, z: p.z - radius },
      max: { x: p.x + radius, y: p.y + height, z: p.z + radius },
    };
    const hit = rayAabb(eye, dir, box, best?.t ?? reach);
    if (hit) best = { actor, t: hit.t };
  }
  // Too close for a rocket: the launcher's own bots know better, and so do we.
  if (!best || best.t < (weapon.fire.type === 'projectile' ? weapon.bot?.minRange ?? 0 : 0)) return null;
  return arena.raycast(eye, dir, best.t) ? null : best.actor;
}

export class AutoFire {
  constructor() { this.reset(); }

  reset() { this.left = 0; this.clock = 0; this.release = 0; }

  /** @returns {boolean} whether the trigger is down this frame */
  step(dt, onTarget, weapon, charge = 0) {
    this.left = onTarget ? LINGER : this.left - dt;
    if (this.left <= 0 || !weapon) { this.reset(); return false; }
    // A wind-up weapon is worth holding until it is full.
    if (weapon.fire.charge) {
      if (charge >= 1) this.release = PULSE;
      this.release -= dt;
      return this.release <= 0;
    }
    if (weapon.fire.auto) return true;
    const down = this.clock % (PULSE * 2) < PULSE;
    this.clock += dt;
    return down;
  }
}
