import { v3, set, sub, normalize, cross, dot, length, distance, anglesFromDir, clamp } from '../math/vec3.js';
import { hasMagazine, magazineSize } from '../sim/weapons.js';

/**
 * How close a bot wants to be. A weapon may override the profile's band —
 * a shotgun has no business holding the profile's 9-34 m.
 */
function bandFor(profile, weapon) {
  return weapon?.bot?.preferredRange ?? profile.preferredRange;
}

function minRangeFor(profile, weapon) {
  return weapon?.bot?.minRange ?? profile.rocketMinRange;
}

const DEG = Math.PI / 180;

/** Waypoints you must actually reach: cutting the corner is walking into a wall. */
const INDOORS = new Set(['house', 'basement', 'tunnel', 'trench']);

/**
 * A bot is a command source, nothing more. It produces the same command object
 * a keyboard produces, so the simulation cannot tell the difference — which is
 * also what lets the host run bots for a networked match later.
 *
 * Beatability comes from three deliberate handicaps, all read from the profile
 * JSON: a reaction delay before a freshly spotted target may be shot at, an
 * aim error cone that drifts rather than snapping, and a finite turn rate.
 */
export class Bot {
  constructor({ profile, rng, name }) {
    this.profile = profile;
    this.rng = rng;
    this.name = name;

    this.aimDir = v3(0, 0, -1);
    this.desiredDir = v3(0, 0, -1);
    this.aimSynced = false;
    this.targetId = null;
    this.targetFirstSeenAt = 0;
    this.targetLastSeenAt = -Infinity;
    this.lastKnownPos = null;
    this.reactionReadyAt = Infinity;
    this.aimErrorDeg = 0;
    this.errorAngle = rng.next() * Math.PI * 2;
    this.driftPhase = rng.next() * Math.PI * 2;

    this.path = null;
    this.pathIndex = 0;
    this.repathAt = 0;
    this.goalNodeId = null;

    this.triggerDown = false;
    this.strafeSign = rng.chance(0.5) ? 1 : -1;
    this.strafeUntil = 0;
    this.nextPerceptionAt = 0;
    this.stuckTimer = 0;
    this.lastPos = v3();
  }

  think(world, self, dt) {
    if (!self.alive) {
      this.targetId = null;
      this.path = null;
      this.aimSynced = false; // re-sync to wherever we respawn facing
      return { forward: 0, strafe: 0, jump: false, fire: false, yaw: self.yaw, pitch: self.pitch };
    }

    if (!this.aimSynced) {
      self.viewDir(this.aimDir);
      this.desiredDir = { ...this.aimDir };
      this.aimSynced = true;
    }

    const now = world.time;
    if (now >= this.nextPerceptionAt) {
      this.nextPerceptionAt = now + this.profile.perceptionIntervalSec;
      this.#perceive(world, self);
    }

    const target = this.targetId != null ? world.actorById(this.targetId) : null;
    const engaged = target && target.alive && (now - this.targetLastSeenAt) < this.profile.forgetTargetSec;
    if (!engaged) this.targetId = null;

    // Nobody shoots anybody while Mom is about.
    const order = world.mom?.orderFor(self);
    if (order) return this.#obey(world, self, order, dt, now);

    const weaponSlot = this.#chooseWeapon(world, self, engaged ? target : null);
    const desiredAim = this.#desiredAim(world, self, engaged ? target : null);
    this.desiredDir = desiredAim;
    this.#steerAim(desiredAim, dt);

    const { yaw, pitch } = anglesFromDir(this.aimDir);
    const movement = this.#move(world, self, engaged ? target : null, yaw, dt, now);
    const wantsFire = this.#shouldFire(world, self, engaged ? target : null, now);
    // A semi-automatic weapon needs the trigger released between shots, so the
    // bot pulses it the way a player taps the mouse.
    const weapon = world.weaponById(self.loadout[weaponSlot]);
    const fire = weapon?.fire.auto === false
      ? wantsFire && !this.triggerDown
      : wantsFire;
    this.triggerDown = fire;

    return {
      forward: movement.forward,
      strafe: movement.strafe,
      jump: movement.jump,
      // Only ever to climb down: see the ladder rule in movement.js.
      crouch: this.#climbingDown(world, self),
      yaw,
      pitch,
      fire,
      weaponSlot,
      reload: this.#shouldReload(world, self, weapon, engaged),
    };
  }

  // --- perception ----------------------------------------------------------

  #perceive(world, self) {
    const profile = this.profile;
    const eye = self.eye(v3());
    const forward = self.viewDir(v3());
    const halfFov = Math.cos((profile.fovDeg * 0.5) * DEG);

    let best = null;
    let bestScore = Infinity;

    for (const other of world.actors) {
      if (other === self || !other.alive) continue;
      if (world.rules.teams && other.team === self.team) continue;

      const center = other.center(v3());
      const toTarget = sub(v3(), center, eye);
      const dist = length(toTarget);
      if (dist > profile.viewRange) continue;
      normalize(toTarget, toTarget);
      if (dot(toTarget, forward) < halfFov) continue;
      if (!world.arena.lineOfSight(eye, center)) continue;

      // Prefer whoever is closest, but stay sticky on the current target.
      const score = dist * (other.id === this.targetId ? 0.6 : 1);
      if (score < bestScore) { bestScore = score; best = other; }
    }

    if (best) {
      if (best.id !== this.targetId) {
        this.targetId = best.id;
        this.targetFirstSeenAt = world.time;
        this.reactionReadyAt = world.time + this.rng.range(profile.reactionTimeSec);
        this.aimErrorDeg = this.rng.range(profile.aimErrorDeg);
        this.errorAngle = this.rng.next() * Math.PI * 2;
      }
      this.targetLastSeenAt = world.time;
      this.lastKnownPos = best.center(v3());
    }
  }

  // --- aiming --------------------------------------------------------------

  #desiredAim(world, self, target) {
    const eye = self.eye(v3());
    if (!target) {
      // No target: look where we are going, with a slight downward bias.
      const node = this.path?.[this.pathIndex];
      if (node) {
        const dir = normalize(v3(), sub(v3(), node.pos, eye));
        dir.y *= 0.4;
        return normalize(dir, dir);
      }
      return self.viewDir(v3());
    }

    const weapon = world.weaponById(self.weaponId);
    const aimPoint = target.center(v3());

    if (weapon?.fire.type === 'projectile') {
      // Lead the target, scaled by skill so weak bots consistently miss behind.
      const travel = distance(eye, aimPoint) / (weapon.projectile.speed || 40);
      const lead = this.profile.rocketLeadSkill;
      aimPoint.x += target.velocity.x * travel * lead;
      aimPoint.y += target.velocity.y * travel * lead * 0.5;
      aimPoint.z += target.velocity.z * travel * lead;
      // Aim at the feet of a grounded target so splash still connects.
      if (target.grounded) aimPoint.y = target.position.y + 0.25;
    }

    const dir = normalize(v3(), sub(v3(), aimPoint, eye));
    return this.#applyAimError(dir);
  }

  /**
   * Offset the aim by a persistent error that slowly rotates around the target
   * rather than oscillating through it. If the offset passed through dead
   * centre every cycle, even a very wide cone would land plenty of shots on a
   * standing target and the difficulty profiles would all play the same.
   */
  #applyAimError(dir) {
    if (this.aimErrorDeg <= 0) return dir;
    const up = Math.abs(dir.y) > 0.99 ? v3(0, 0, 1) : v3(0, 1, 0);
    const right = normalize(v3(), cross(v3(), dir, up));
    const trueUp = cross(v3(), right, dir);
    const spread = Math.tan(this.aimErrorDeg * DEG);
    // Magnitude breathes between 60% and 100% of the cone; it never collapses.
    const wobble = 0.8 + 0.2 * Math.sin(this.driftPhase * 1.7);
    const angle = this.errorAngle + this.driftPhase * 0.45;
    const ox = Math.cos(angle) * spread * wobble;
    const oy = Math.sin(angle) * spread * wobble;
    return normalize(v3(), {
      x: dir.x + right.x * ox + trueUp.x * oy,
      y: dir.y + right.y * ox + trueUp.y * oy,
      z: dir.z + right.z * ox + trueUp.z * oy,
    });
  }

  #steerAim(desired, dt) {
    this.driftPhase += dt * this.profile.aimDriftHz * Math.PI * 2;
    const rate = clamp(this.profile.aimTrackSpeed * dt, 0, 1);
    this.aimDir.x += (desired.x - this.aimDir.x) * rate;
    this.aimDir.y += (desired.y - this.aimDir.y) * rate;
    this.aimDir.z += (desired.z - this.aimDir.z) * rate;
    normalize(this.aimDir, this.aimDir);
  }

  // --- weapon choice -------------------------------------------------------

  #chooseWeapon(world, self, target) {
    let bestSlot = self.weaponIndex;
    let bestScore = -Infinity;
    const dist = target ? distance(self.position, target.position) : 20;

    for (let i = 0; i < self.loadout.length; i++) {
      const weapon = world.weaponById(self.loadout[i]);
      if (!weapon) continue;
      // A full magazine and an empty pouch is a usable weapon. Counting only
      // the pouch would have the bot throw away a loaded gun.
      const supply = (self.ammo[weapon.id] ?? 0) + (self.mag[weapon.id] ?? 0);
      if (!world.rules.infiniteAmmo && supply <= 0) continue;

      // Rockets own the mid range: suicidal in your face, and too slow to
      // lead at long range, where the hitscan rifle is simply better.
      const ROCKET_BAND = 38;
      let score;
      if (weapon.splash) {
        if (dist < minRangeFor(this.profile, weapon)) score = -1;
        else score = dist < ROCKET_BAND ? 2.3 : 1.1;
      } else {
        score = 2.0;
      }
      if (score > bestScore) { bestScore = score; bestSlot = i; }
    }
    return bestSlot;
  }

  /**
   * Bots reload when the gun is empty, and otherwise only when nothing is
   * shooting at them. Topping up mid-fight would be the correct play and a
   * miserable opponent — it would mean every bot vanishes behind a reload the
   * moment you trade shots with it.
   */
  #shouldReload(world, self, weapon, engaged) {
    if (!weapon || !hasMagazine(weapon) || world.rules.infiniteAmmo) return false;
    if ((self.ammo[weapon.id] ?? 0) <= 0) return false;
    const mag = self.mag[weapon.id] ?? 0;
    if (mag <= 0) return true;
    return !engaged && mag < magazineSize(weapon) * 0.5;
  }

  // --- movement ------------------------------------------------------------

  #move(world, self, target, yaw, dt, now) {
    let wish = v3();
    let jump = false;

    if (target) {
      wish = this.#combatMove(world, self, target, now);
    } else {
      wish = this.#patrolMove(world, self, now);
    }

    // Unstick: if we have barely moved while wanting to, hop and re-path.
    const moved = distance(self.position, this.lastPos);
    set(this.lastPos, self.position.x, self.position.y, self.position.z);
    if (length(wish) > 0.1 && moved < 0.02 * 60 * dt) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 0.5) {
        jump = true;
        this.repathAt = 0;
        this.stuckTimer = 0;
        this.strafeSign *= -1;
        this.sidestepUntil = now + 0.45;
      }
    } else {
      this.stuckTimer = 0;
    }

    if (self.grounded && this.rng.chance(this.profile.jumpChance * dt)) jump = true;
    if (self.onLadder) jump = false; // jumping is how you let go

    wish = this.#sidestep(wish, now);

    // Project the world-space wish direction into the command's local axes.
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    const forward = wish.x * -sin + wish.z * -cos;
    const strafe = wish.x * cos + wish.z * -sin;
    return { forward: clamp(forward, -1, 1), strafe: clamp(strafe, -1, 1), jump };
  }

  #combatMove(world, self, target, now) {
    const weapon = world.weaponById(self.weaponId);
    const [minRange, maxRange] = bandFor(this.profile, weapon);
    const toTarget = sub(v3(), target.position, self.position);
    toTarget.y = 0;
    const dist = length(toTarget);
    normalize(toTarget, toTarget);

    const wish = v3();
    if (dist < minRange) {
      wish.x -= toTarget.x; wish.z -= toTarget.z;
    } else if (dist > maxRange) {
      wish.x += toTarget.x; wish.z += toTarget.z;
    }

    if (now >= this.strafeUntil) {
      this.strafeUntil = now + this.rng.range(this.profile.strafeSwitchSec);
      if (this.rng.chance(0.5)) this.strafeSign *= -1;
    }
    if (this.rng.chance(this.profile.strafeChance)) {
      // Perpendicular on the horizontal plane.
      wish.x += -toTarget.z * this.strafeSign;
      wish.z += toTarget.x * this.strafeSign;
    }
    return length(wish) > 1e-3 ? normalize(wish, wish) : wish;
  }

  /** Walk somewhere and press use on arrival, tapping rather than holding. */
  #obey(world, self, order, dt, now) {
    this.triggerDown = false;
    this.targetId = null;
    const to = order.pos;
    const there = to && Math.hypot(to.x - self.position.x, to.z - self.position.z) < 1.1
      && Math.abs(to.y - self.position.y) < 1.2;
    let wish = v3();
    let jump = false;
    if (!there) {
      if (to) {
        const key = `${to.x},${to.y},${to.z}`;
        if (key !== this.orderKey) { this.orderKey = key; this.repathAt = 0; }
        this.lastKnownPos = to;
        this.targetLastSeenAt = now;
      } else if (this.orderKey) {
        // Nowhere in particular to be: wander, do not go back to the last job.
        this.orderKey = null;
        this.lastKnownPos = null;
        this.path = null;
      }
      wish = this.#patrolMove(world, self, now);
      // The last step, from the nearest waypoint to the spot itself.
      if (to && !this.path) {
        wish = normalize(v3(), v3(to.x - self.position.x, 0, to.z - self.position.z));
      }
    }
    const moved = distance(self.position, this.lastPos);
    set(this.lastPos, self.position.x, self.position.y, self.position.z);
    this.stuckTimer = length(wish) > 0.1 && moved < 1.2 * dt ? this.stuckTimer + dt : 0;
    if (this.stuckTimer > 0.5) {
      jump = !self.onLadder;
      this.stuckTimer = 0;
      this.repathAt = 0;
      this.strafeSign *= -1;
      this.sidestepUntil = now + 0.45;
    }
    wish = this.#sidestep(wish, now);
    if (length(wish) > 0.1) this.desiredDir = wish;
    this.#steerAim(this.desiredDir, dt);
    const { yaw, pitch } = anglesFromDir(this.aimDir);
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    return {
      forward: clamp(wish.x * -sin + wish.z * -cos, -1, 1),
      strafe: clamp(wish.x * cos + wish.z * -sin, -1, 1),
      jump, crouch: this.#climbingDown(world, self), yaw, pitch, fire: false,
      use: !!(there && order.use && !self.usedLastTick),
    };
  }

  /** The next waypoint is up or down a ladder beside us: make for the rungs. */
  #ladderToward(world, self, vertical) {
    const p = self.position;
    for (const { box, face } of world.arena.ladders) {
      const to = v3((box.min.x + box.max.x) / 2 - p.x, 0, (box.min.z + box.max.z) / 2 - p.z);
      if (length(to) > 3.4 || p.y > box.max.y + 1 || p.y < box.min.y - 1) continue;
      if (vertical > 0 && p.y > box.max.y - 1.2) continue; // nearly up: step off
      if (face && length(to) < 0.35) return v3(face[0], 0, face[1]);
      return length(to) > 0.05 ? normalize(to, to) : v3(1, 0, 0);
    }
    return null;
  }

  /** Just been stuck: go round whatever it was, alternating sides. */
  #sidestep(wish, now) {
    if (now >= (this.sidestepUntil ?? 0) || length(wish) < 0.1) return wish;
    const s = this.strafeSign;
    return normalize(v3(), v3(wish.x * 0.2 - wish.z * s, 0, wish.z * 0.2 + wish.x * s));
  }

  /** Pressed before reaching the rungs, or the first tick on them goes up. */
  #climbingDown(world, self) {
    const node = this.path?.[this.pathIndex];
    if (!node || node.pos.y >= self.position.y - 1) return false;
    return self.onLadder || (!self.grounded && !!this.#ladderToward(world, self, node.pos.y - self.position.y));
  }

  #patrolMove(world, self, now) {
    // Never think again in mid-air or halfway up a ladder: the nearest waypoint flips from
    // the bottom to the top, and so would the bot, for ever.
    if (!this.path || this.pathIndex >= this.path.length || (now >= this.repathAt && self.grounded && !self.onLadder)) {
      this.#repath(world, self, now);
    }
    // Consume every node we are already standing on — a loop, with one repath
    // per tick, never recursion. The goal can be sticky (the last place we saw
    // someone), so #repath can deal the same path again; recursing back into
    // it from its end would re-deal it forever and never return.
    while (this.path) {
      const node = this.path[this.pathIndex];
      if (!node) { this.path = null; break; }

      const flat = sub(v3(), node.pos, self.position);
      const vertical = flat.y;
      flat.y = 0;
      const ladder = Math.abs(vertical) > 1.2 ? this.#ladderToward(world, self, vertical) : null;
      if (ladder) return ladder;
      // The foot of a ladder has to be stood on, not passed near.
      const next = this.path[this.pathIndex + 1];
      const close = next && next.pos.y - node.pos.y > 3 ? 0.5
        : node.tags.some((t) => INDOORS.has(t)) ? 0.7 : 1.6;
      if (length(flat) >= close || Math.abs(vertical) >= 2.2) {
        return normalize(flat, flat);
      }
      this.pathIndex += 1;
      if (this.pathIndex >= this.path.length) {
        this.path = null;
        // Arrived at the end of the path, so if we were heading for where we
        // last saw someone, we are there now. Forget it, or the next repath
        // heads right back to the spot we are standing on.
        this.lastKnownPos = null;
      }
    }
    return v3();
  }

  #repath(world, self, now) {
    this.repathAt = now + this.profile.repathSec;
    const nav = world.nav;
    if (nav.size === 0) { this.path = null; return; }

    const from = nav.nearestVisible(self.position, world.arena);
    // Head for the last place we saw someone, otherwise wander.
    const goalPos = this.lastKnownPos && (now - this.targetLastSeenAt) < 8 ? this.lastKnownPos : null;
    const goal = goalPos ? nav.nearestVisible(goalPos, world.arena) : nav.randomNode(this.rng);
    if (!from || !goal) { this.path = null; return; }

    const path = nav.findPath(from.id, goal.id);
    this.path = path && path.length > 1 ? path : (from === goal ? null : [goal]);
    // Skip the node we are starting from, unless it is the foot of a ladder:
    // that one has to be stood on, however close by we are.
    const climbs = this.path?.[1] && this.path[1].pos.y - from.pos.y > 3;
    this.pathIndex = this.path && this.path[0] === from && !climbs
      && (!this.path[1] || nav.clear(self.position, this.path[1].pos, world.arena)) ? 1 : 0;
  }

  // --- shooting ------------------------------------------------------------

  #shouldFire(world, self, target, now) {
    if (!target) return false;
    if (now < this.reactionReadyAt) return false;

    const weapon = world.weaponById(self.weaponId);
    if (!weapon) return false;

    const eye = self.eye(v3());
    const center = target.center(v3());
    const dist = distance(eye, center);

    // Do not rocket your own feet when the enemy is in your face.
    if (weapon.splash && dist < minRangeFor(this.profile, weapon)) return false;
    if (!world.arena.lineOfSight(eye, center)) return false;

    // Gate on how close the aim has settled to where the bot *means* to point,
    // not to the target itself. The aim error is the handicap; if firing also
    // required true accuracy the two would cancel out and the bot would either
    // never shoot or never miss.
    const cone = Math.cos(this.profile.fireConeDeg * DEG);
    if (dot(this.aimDir, this.desiredDir) < cone) return false;

    // Still refuse shots that are nowhere near the target at all, so a bot
    // mid-turn does not spray across the room.
    const toTarget = normalize(v3(), sub(v3(), center, eye));
    if (dot(this.aimDir, toTarget) < Math.cos(35 * DEG)) return false;

    // Never fire into a wall that is closer than the target.
    const blocked = world.arena.raycast(eye, this.aimDir, dist - 0.5);
    if (blocked) return false;

    return true;
  }
}
