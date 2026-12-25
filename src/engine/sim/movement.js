import { v3, set, dot, length, clamp } from '../math/vec3.js';
import { overlaps } from '../math/aabb.js';

// Shared and never written to: a pinned actor's wish direction.
const LADDER_SPEED = 5;
const ZERO = Object.freeze({ x: 0, y: 0, z: 0 });

/**
 * Quake-family movement: high ground friction, capped air acceleration, and a
 * step-up pass so stairs are walkable. Keeping the classic accelerate() means
 * strafe-jumping falls out for free, which is most of why UT movement feels
 * the way it does.
 */

export function playerBox(pos, hitbox, out = { min: v3(), max: v3() }) {
  const r = hitbox.radius;
  set(out.min, pos.x - r, pos.y, pos.z - r);
  set(out.max, pos.x + r, pos.y + hitbox.height, pos.z + r);
  return out;
}

function accelerate(vel, wishDir, wishSpeed, accel, dt) {
  const current = dot(vel, wishDir);
  const add = wishSpeed - current;
  if (add <= 0) return;
  const accelSpeed = Math.min(accel * wishSpeed * dt, add);
  vel.x += wishDir.x * accelSpeed;
  vel.y += wishDir.y * accelSpeed;
  vel.z += wishDir.z * accelSpeed;
}

function applyFriction(vel, friction, dt) {
  const speed = Math.hypot(vel.x, vel.z);
  if (speed < 1e-4) { vel.x = 0; vel.z = 0; return; }
  // A stop speed keeps slow drift from lingering forever.
  const control = Math.max(speed, 4);
  const drop = control * friction * dt;
  const scale = Math.max(0, speed - drop) / speed;
  vel.x *= scale;
  vel.z *= scale;
}

/**
 * Advance one actor by dt. `intent` carries a normalised wish direction in
 * world space plus jump/crouch flags; the caller decides whether that came
 * from a keyboard or from a bot.
 */
export function moveActor(actor, arena, intent, dt, rules) {
  const move = actor.moveParams;
  const vel = actor.velocity;
  const grounded = actor.grounded;

  // Down the sights you walk; crouching is still the slowest thing you can do.
  // A status effect can slow you, or nail you to the floor outright. Pinned
  // still falls and still shoots — it only takes the walking away.
  const mods = actor.mods ?? { moveSpeedScale: 1, jumpScale: 1, canMove: true };
  const crouching = intent.crouch && rules.canCrouch;
  const baseSpeed = crouching ? move.crouchSpeed
    : intent.aim ? (move.adsSpeed ?? move.maxSpeed * 0.45)
      : move.maxSpeed;
  const maxSpeed = baseSpeed * rules.moveSpeedScale * mods.moveSpeedScale;
  const wishDir = mods.canMove ? intent.wishDir : ZERO;

  if (grounded) {
    applyFriction(vel, move.friction, dt);
    accelerate(vel, wishDir, maxSpeed, move.groundAccel, dt);
    if (intent.jump && rules.canJump && mods.canMove && actor.jumpCooldown <= 0) {
      vel.y = move.jumpVelocity * rules.jumpScale * mods.jumpScale;
      actor.grounded = false;
      actor.jumpCooldown = 0.08;
      actor.events.push({ type: 'jump' });
    }
  } else {
    // Air control: accelerate toward the wish direction but only up to a small
    // speed, which is what makes air-strafing gain speed instead of capping.
    const airSpeed = Math.min(maxSpeed, move.airMaxSpeed * rules.airAccelScale);
    accelerate(vel, wishDir, airSpeed, move.airAccel * rules.airAccelScale, dt);
  }

  // On a ladder: push any way to climb, crouch or look down to descend, let go to slide
  // slowly. Jumping lets go, so you can always throw yourself off one.
  let ladder = mods.canMove && !intent.jump
    && arena.ladderAt(playerBox(actor.position, actor.hitbox, scratchBox));
  // Standing at the foot of one, only pushing at the rungs climbs. Any other
  // way is you walking off down the tunnel.
  if (ladder?.face && grounded
    && wishDir.x * ladder.face[0] + wishDir.z * ladder.face[1] < 0.5) ladder = null;
  actor.onLadder = !!ladder;
  if (ladder) {
    const moving = wishDir.x !== 0 || wishDir.z !== 0;
    // Below the top you mostly go up, or a push would carry you out of the
    // bottom of the shaft before you had climbed into it.
    const drift = ladder.box.max.y - actor.position.y < 1.2 ? 3 : 1.2;
    vel.x = wishDir.x * drift;
    vel.z = wishDir.z * drift;
    vel.y = intent.crouch || (moving && intent.lookingDown) ? -LADDER_SPEED : moving ? LADDER_SPEED : -1.2;
  } else {
    vel.y += arena.gravity * rules.gravityScale * dt;
  }
  const terminal = 90;
  if (vel.y < -terminal) vel.y = -terminal;

  actor.jumpCooldown = Math.max(0, actor.jumpCooldown - dt);
  integrate(actor, arena, dt);
  applyJumpPads(actor, arena, !!intent.jump && rules.canJump, dt);
}

const scratchBox = { min: v3(), max: v3() };
const probeBox = { min: v3(), max: v3() };

function collidesAt(arena, pos, hitbox) {
  playerBox(pos, hitbox, probeBox);
  for (const brush of arena.query(probeBox)) {
    if (overlaps(probeBox, brush.box)) return brush;
  }
  return null;
}

/**
 * Move along each axis separately and cancel velocity on whichever axis is
 * blocked. Y runs first so `grounded` is known before horizontal motion, which
 * is what lets the step-up pass work.
 */
function integrate(actor, arena, dt) {
  const { position: pos, velocity: vel, hitbox } = actor;
  const move = actor.moveParams;
  actor.groundedPrev = actor.grounded;
  actor.grounded = false;

  // --- vertical ---
  const dy = vel.y * dt;
  if (dy !== 0) {
    pos.y += dy;
    const hit = collidesAt(arena, pos, hitbox);
    if (hit) {
      if (dy < 0) {
        pos.y = hit.box.max.y;
        actor.grounded = true;
        actor.landingSpeed = -vel.y;
      } else {
        pos.y = hit.box.min.y - hitbox.height;
      }
      vel.y = 0;
    }
  }
  // A short ground probe keeps `grounded` true while walking over seams.
  if (!actor.grounded && vel.y <= 0) {
    const probe = { x: pos.x, y: pos.y - 0.06, z: pos.z };
    if (collidesAt(arena, probe, hitbox)) actor.grounded = true;
  }

  // --- horizontal, with a step-up retry ---
  for (const axis of ['x', 'z']) {
    const delta = vel[axis] * dt;
    if (delta === 0) continue;
    const before = pos[axis];
    pos[axis] += delta;
    if (!collidesAt(arena, pos, hitbox)) continue;

    const stepped = tryStepUp(arena, pos, hitbox, move.stepHeight, actor.grounded || actor.groundedPrev);
    if (!stepped) {
      pos[axis] = before;
      vel[axis] = 0;
    }
  }
}

/**
 * Step onto whatever is in the way, if its top is within stepHeight.
 *
 * Only as high as that top, never by the whole stepHeight first: that needs
 * half a metre of spare headroom, and a doorway with a raised floor has none,
 * so you could walk out of a shed but not into it.
 */
function tryStepUp(arena, pos, hitbox, stepHeight, grounded) {
  if (!grounded || stepHeight <= 0) return false;
  const originalY = pos.y;
  // A riser can have another right behind it, so look again after each.
  for (let i = 0; i < 4; i++) {
    const hit = collidesAt(arena, pos, hitbox);
    if (!hit) return true;
    if (hit.box.max.y - originalY > stepHeight + 1e-6) break;
    pos.y = hit.box.max.y;
  }
  pos.y = originalY;
  return false;
}

/** How far off the bounce a jump can be and still count, before and after. */
const TRAMPOLINE_EARLY = 0.35;
const TRAMPOLINE_LATE = 0.18;

/** Leave a trampoline faster, and faster again for every jump in a row. */
function trampolineJump(actor, [first, add, most]) {
  actor.velocity.y = Math.min(most, first + add * (actor.bounces ?? 0));
  actor.bounces = (actor.bounces ?? 0) + 1;
  actor.lateJump = null;
}

function applyJumpPads(actor, arena, jumping, dt) {
  // Remember a jump for a moment, so a tap on the way down is not wasted.
  actor.jumpWanted = jumping ? TRAMPOLINE_EARLY : Math.max(0, (actor.jumpWanted ?? 0) - dt);
  if (actor.grounded) { actor.bounces = 0; actor.lateJump = null; }
  if (actor.lateJump) {
    actor.lateJump.left -= dt;
    if (actor.lateJump.left <= 0) { actor.lateJump = null; actor.bounces = 0; }
    else if (jumping) trampolineJump(actor, actor.lateJump.boost);
  }
  playerBox(actor.position, actor.hitbox, scratchBox);
  const pad = arena.jumpPadAt(scratchBox);
  if (!pad) { actor.onPad = false; return; }
  if (actor.onPad) return; // only fire once per entry
  actor.onPad = true;
  actor.grounded = false;
  if (!pad.boost) actor.velocity.x = pad.launch.x;
  actor.velocity.y = pad.launch.y;
  if (!pad.boost) actor.velocity.z = pad.launch.z;
  if (pad.boost) {
    // Sideways speed is left alone, so you can steer off, or onto the roof.
    if (actor.jumpWanted > 0) trampolineJump(actor, pad.boost);
    else actor.lateJump = { left: TRAMPOLINE_LATE, boost: pad.boost };
  }
  actor.events.push({ type: 'jumppad', pad: pad.index });
}

/** Knockback from explosions and bullet impacts. */
export function applyImpulse(actor, impulse, scale = 1) {
  actor.velocity.x += impulse.x * scale;
  actor.velocity.y += impulse.y * scale;
  actor.velocity.z += impulse.z * scale;
  if (impulse.y > 0.1) actor.grounded = false;
}

export const horizontalSpeed = (vel) => Math.hypot(vel.x, vel.z);
export { clamp, length };
