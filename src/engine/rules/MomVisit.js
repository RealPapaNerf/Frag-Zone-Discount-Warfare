import { v3, distance, dirFromAngles } from '../math/vec3.js';
import { resetAmmo } from '../sim/weapons.js';

/**
 * Mom Comes Home. Once a match, at a time nobody knows, the car pulls in.
 *
 *   away -> warning -> home -> scramble -> gone
 *
 * In the warning you hide your weapon and claim a chore. There is always one
 * chore fewer than there are players. While she is home she walks the house
 * and yard, and anyone she sees armed, or not doing a chore, is grounded: they
 * haul the log pile before they get a weapon back, however long that takes.
 * When she leaves, whatever was hidden belongs to whoever opens it first.
 *
 * Runs on the host. Guests see `snapshot()`.
 */
const REACH = 1.9;       // metres from a stash or a chore spot
const WORK_REACH = 2.4;  // a little drift is still working

export class MomVisit {
  constructor(world, spec) {
    this.world = world;
    this.spec = { scrambleSec: 20, speed: 4.2, sightM: 16, fovDeg: 130, ...spec };
    const doc = world.arena.doc;
    this.allChores = doc.chores.filter((c) => !c.punishment);
    this.penance = doc.chores.find((c) => c.punishment) ?? doc.chores[0];
    this.reset();
  }

  reset() {
    const [soonest, latest] = this.spec.arrivesSec;
    this.phase = 'away';
    this.endsAt = (this.world.time ?? 0) + this.world.rng.range(soonest, latest);
    this.chores = [];
    this.stashes = (this.world.arena.doc.stashes ?? []).map((s) => ({ id: s.id, pos: vec(s.pos), kit: null, by: null }));
    this.grounded = new Map(); // actorId -> {spot, progress}
    this.taken = new Set();    // actors owed their weapons back
    this.pos = null;
    this.yaw = 0;
    this.path = null;
  }

  get active() { return this.phase === 'warning' || this.phase === 'home'; }

  /* ---------------- the clock ---------------- */

  step(dt) {
    const world = this.world;
    if (world.match.state !== 'active') return;
    this.#work(dt);
    if (this.phase === 'home') this.#patrol(dt);
    if (this.phase === 'gone' || world.time < this.endsAt) return;

    if (this.phase === 'away') {
      this.#dealChores();
      this.#enter('warning', this.spec.warningSec);
    } else if (this.phase === 'warning') {
      const start = this.#frontDoor();
      this.pos = { ...start };
      this.#enter('home', this.spec.homeSec);
    } else if (this.phase === 'home') {
      this.pos = null;
      this.#enter('scramble', this.spec.scrambleSec);
    } else {
      // Anyone still empty-handed gets their own kit, or the match would
      // leave them with nothing to do but die.
      this.phase = 'gone';
      this.chores = [];
      for (const actor of world.actors) {
        if (actor.loadout.length === 0 && !this.grounded.has(actor.id)) this.#rearm(actor);
      }
      this.taken.clear();
      this.#announce();
    }
  }

  #enter(phase, seconds) {
    this.phase = phase;
    this.endsAt = this.world.time + seconds;
    this.#announce();
  }

  #announce() { this.world.events.emit('momPhase', { phase: this.phase }); }

  /** One fewer than there are players, and never none. */
  #dealChores() {
    const pool = [...this.allChores];
    const want = Math.max(1, Math.min(pool.length, this.world.actors.length - 1));
    this.chores = [];
    while (this.chores.length < want) {
      const [def] = pool.splice(this.world.rng.int(pool.length), 1);
      this.chores.push({ def, by: null, spot: 0, progress: 0, done: false });
    }
  }

  /* ---------------- what players do ---------------- */

  /** @returns {object|null} what the use key did, or null to let doors have it */
  tryUse(actor) {
    if (this.phase === 'away' || this.phase === 'gone' || this.grounded.has(actor.id)) return null;

    // Of the spots in reach, the nearest one that is any use: a full fridge
    // must not stop you using the oven beside it.
    const armed = actor.loadout.length > 0;
    const stash = this.#closest(actor, this.stashes.filter((s) => near(actor.position, s.pos, REACH) && !s.kit === armed), (s) => s.pos);
    if (stash && armed && this.active) {
      stash.kit = { loadout: [...actor.loadout], ammo: { ...actor.ammo }, mag: { ...actor.mag } };
      stash.by = actor.id;
      this.#disarm(actor);
      this.world.events.emit('momStash', { id: actor.id, stash: stash.id });
      return { kind: 'stash', id: stash.id };
    }
    if (stash && !armed && this.phase === 'scramble') {
      this.#disarm(actor);
      actor.loadout = stash.kit.loadout;
      Object.assign(actor.ammo, stash.kit.ammo);
      Object.assign(actor.mag, stash.kit.mag);
      stash.kit = null;
      stash.by = null;
      return { kind: 'unstash', id: stash.id };
    }
    if (!this.active || this.choreOf(actor.id)) return null;
    const chore = this.chores.find((c) => !c.by && near(actor.position, vec(c.def.spots[0]), REACH));
    if (!chore) return null;
    chore.by = actor.id;
    this.world.events.emit('momChore', { id: actor.id, chore: chore.def.id });
    return { kind: 'chore', id: chore.def.id };
  }

  choreOf(id) { return this.chores.find((c) => c.by === id) ?? null; }

  /** Progress is standing at the spot. Each spot done moves you to the next. */
  #work(dt) {
    if (this.active) {
      for (const chore of this.chores) {
        const actor = chore.by && this.world.actorById(chore.by);
        if (!actor?.alive || chore.done) continue;
        if (!near(actor.position, vec(chore.def.spots[chore.spot]), WORK_REACH)) continue;
        chore.progress += dt / (chore.def.secPerSpot ?? 3);
        if (chore.progress < 1) continue;
        chore.progress = 0;
        if (chore.spot < chore.def.spots.length - 1) { chore.spot += 1; continue; }
        chore.done = true;
        actor.score += chore.def.points ?? 1;
        this.world.events.emit('momChoreDone', { id: actor.id, chore: chore.def.id, points: chore.def.points ?? 1 });
      }
    }
    for (const [id, sentence] of this.grounded) {
      const actor = this.world.actorById(id);
      if (!actor?.alive) continue;
      if (!near(actor.position, vec(this.penance.spots[sentence.spot]), WORK_REACH)) continue;
      sentence.progress += dt / (this.penance.secPerSpot ?? 1.5);
      if (sentence.progress < 1) continue;
      sentence.progress = 0;
      sentence.spot += 1;
      if (sentence.spot < this.penance.spots.length) continue;
      this.grounded.delete(id);
      if (!this.active) this.#rearm(actor);
      this.world.events.emit('momReleased', { id });
    }
  }

  /** A finished chore keeps you safe as long as you stay near it. */
  lookingBusy(actor) {
    const chore = this.choreOf(actor.id);
    return !!chore && chore.def.spots.some((s) => near(actor.position, vec(s), WORK_REACH + 1));
  }

  ground(actor, reason) {
    if (this.grounded.has(actor.id)) return;
    const chore = this.choreOf(actor.id);
    if (chore && !chore.done) { chore.by = null; chore.progress = 0; chore.spot = 0; }
    this.grounded.set(actor.id, { spot: 0, progress: 0 });
    this.#disarm(actor);
    actor.score -= 1;
    this.world.events.emit('momGrounded', { id: actor.id, name: actor.name, reason });
  }

  /** She can hear that. Anywhere on the property. */
  onShot(actor) { if (this.phase === 'home') this.ground(actor, 'shooting'); }

  /** Nobody respawns with a rifle in front of their mother. */
  onRespawn(actor) {
    if (this.phase === 'home' || this.grounded.has(actor.id)) this.#disarm(actor);
  }

  onLeave(id) {
    this.grounded.delete(id);
    this.taken.delete(id);
    for (const chore of this.chores) if (chore.by === id && !chore.done) chore.by = null;
  }

  #disarm(actor) {
    actor.loadout = [];
    actor.weaponIndex = 0;
    actor.reload = null;
    actor.burst = null;
    actor.chargeSince = null;
    actor.charge = 0;
    this.taken.add(actor.id);
  }

  #rearm(actor) {
    actor.loadout = [...actor.spawnLoadout];
    actor.weaponIndex = 0;
    resetAmmo(actor, actor.loadout.map((id) => this.world.weaponById(id)));
  }

  /* ---------------- Mom ---------------- */

  #frontDoor() {
    const nav = this.world.nav;
    return (nav.byId.get('entry') ?? nav.nodes[0])?.pos ?? v3();
  }

  /** She goes where the chores are, in no order you can rely on. */
  #patrol(dt) {
    const nav = this.world.nav;
    if (!this.path?.length) {
      const chore = this.chores[this.world.rng.int(this.chores.length)];
      const from = nav.nearest(this.pos);
      const goal = this.world.rng.chance(0.7) && chore ? nav.nearestVisible(vec(chore.def.spots[0]), this.world.arena) : nav.randomNode(this.world.rng);
      this.path = (from && goal && nav.findPath(from.id, goal.id))?.map((n) => n.pos) ?? [];
    }
    let left = this.spec.speed * dt;
    while (left > 0 && this.path.length) {
      const to = this.path[0];
      const gap = distance(this.pos, to);
      if (gap <= left) { this.pos = { ...to }; left -= gap; this.path.shift(); continue; }
      this.yaw = Math.atan2(-(to.x - this.pos.x), -(to.z - this.pos.z));
      for (const k of ['x', 'y', 'z']) this.pos[k] += ((to[k] - this.pos[k]) / gap) * left;
      left = 0;
    }
    for (const actor of this.world.actors) {
      if (!actor.alive || this.grounded.has(actor.id) || !this.sees(actor)) continue;
      if (actor.loadout.length > 0) this.ground(actor, 'armed');
      else if (!this.lookingBusy(actor)) this.ground(actor, 'idle');
    }
  }

  sees(actor) {
    const eye = { x: this.pos.x, y: this.pos.y + 1.6, z: this.pos.z };
    const at = actor.eye(v3());
    const gap = distance(eye, at);
    if (gap > this.spec.sightM) return false;
    const look = dirFromAngles(v3(), this.yaw, 0);
    const facing = ((at.x - eye.x) * look.x + (at.z - eye.z) * look.z) / Math.max(gap, 0.01);
    if (gap > 1.5 && facing < Math.cos((this.spec.fovDeg / 2) * Math.PI / 180)) return false;
    return this.world.arena.lineOfSight(eye, at);
  }

  /* ---------------- bots ---------------- */

  /** What a bot should be doing instead of fighting, or null to carry on. */
  orderFor(actor) {
    const sentence = this.grounded.get(actor.id);
    if (sentence) return { pos: vec(this.penance.spots[sentence.spot]), use: false };
    if (this.phase === 'scramble') {
      if (actor.loadout.length > 0) return null;
      const full = this.#closest(actor, this.stashes.filter((s) => s.kit), (s) => s.pos);
      return { pos: full?.pos ?? null, use: true };
    }
    if (!this.active) return actor.loadout.length ? null : { pos: null, use: false };
    if (actor.loadout.length > 0) {
      const empty = this.#closest(actor, this.stashes.filter((s) => !s.kit), (s) => s.pos);
      if (empty) return { pos: empty.pos, use: true };
    }
    const mine = this.choreOf(actor.id);
    if (mine) return { pos: vec(mine.def.spots[mine.spot]), use: false };
    const open = this.#closest(actor, this.chores.filter((c) => !c.by), (c) => vec(c.def.spots[0]));
    return { pos: open ? vec(open.def.spots[0]) : null, use: true };
  }

  #closest(actor, list, where) {
    let best = null, bestGap = Infinity;
    for (const item of list) {
      const p = where(item);
      const gap = distance(actor.position, p) + Math.abs(actor.position.y - p.y) * 3;
      if (gap < bestGap) { bestGap = gap; best = item; }
    }
    return best;
  }

  snapshot() {
    return {
      phase: this.phase,
      endsAt: this.phase === 'away' || this.phase === 'gone' ? null : this.endsAt,
      pos: this.pos ? { ...this.pos } : null,
      yaw: this.yaw,
      chores: this.chores.map((c) => ({ id: c.def.id, by: c.by, spot: c.spot, progress: c.progress, done: c.done })),
      // Who hid what is a secret; that a spot is taken is not.
      stashes: this.phase === 'gone' ? [] : this.stashes.map((s) => ({ id: s.id, full: !!s.kit })),
      grounded: [...this.grounded].map(([id, g]) => ({ id, spot: g.spot, progress: g.progress })),
    };
  }
}

const vec = (p) => ({ x: p[0], y: p[1], z: p[2] });
const near = (a, b, reach) => Math.hypot(a.x - b.x, a.z - b.z) < reach && Math.abs(a.y - b.y) < 1.6;
