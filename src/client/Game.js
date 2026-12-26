import { Renderer } from '../render/Renderer.js';
import { preloadCharacterModel } from '../render/CharacterModel.js';
import { preloadWeaponModels } from '../render/WeaponModels.js';
import { Input } from './Input.js';
import { TouchControls } from './TouchControls.js';
import { whileHidden } from './background.js';
import { AutoFire, enemyUnderCrosshair } from './AutoFire.js';
import { Sound } from './Sound.js';
import { HUD } from './hud/HUD.js';
import { LocalHost } from './LocalHost.js';
import { BootProgress } from './BootProgress.js';

/**
 * Glue: run the loop, feed input to the host, draw whatever the host reports.
 *
 * This file talks to a Host interface, never to World. Swapping LocalHost for
 * a PeerHost is the whole of what milestone 2 has to change here.
 */
export class Game {
  constructor({ canvas, hudRoot, touchRoot, content }) {
    this.content = content;
    this.canvas = canvas;
    this.renderer = new Renderer(canvas, { quality: 'medium' });
    this.hud = new HUD(hudRoot);
    // The HUD names status effects, so it needs their definitions.
    this.hud.effects = content.effects ?? {};
    this.hudRoot = hudRoot;
    // Nothing to report until a match exists; the empty HUD showing through
    // the lobby backdrop just looks like a bug.
    hudRoot.hidden = true;
    this.input = new Input(canvas);
    this.input.onPause = () => this.#onPointerLost();
    this.touch = new TouchControls(touchRoot, this.input);
    this.touch.onPause = () => this.#onPointerLost();
    this.touch.onRematch = () => this.restart();
    this.trigger = new AutoFire();
    this.sound = new Sound(this.input.controls.volume);
    // Whatever you last pointed with is what you are playing with. A laptop with
    // a touch screen should not get thumb buttons because it could have them.
    this.lastPointer = window.matchMedia?.('(pointer: coarse)').matches ? 'touch' : 'mouse';
    this._onPointer = (e) => {
      this.lastPointer = e.pointerType === 'touch' ? 'touch' : 'mouse';
      // After a slow join the first unlock came too late to count.
      if (this.running && !this.paused && this.sound.ctx?.state !== 'running') this.sound.unlock();
    };
    window.addEventListener('pointerdown', this._onPointer, true);
    // Lifting a finger is what a phone counts as a tap. Somebody who came in
    // by a link has not made one yet, so sound and full screen wait for it.
    this._onTap = () => {
      if (!this.running || this.paused || !this.input.touchMode || this.fullscreenAsked) return;
      this.sound.unlock();
      this.#goFullscreen();
    };
    window.addEventListener('pointerup', this._onTap, true);
    // A phone call or a glance at a message: nothing unlocks a pointer for us.
    this._onHidden = () => {
      if (document.hidden && this.input.touchMode && !this.paused) this.#onPointerLost();
    };
    document.addEventListener('visibilitychange', this._onHidden);
    this._stopHidden = whileHidden((dt) => this.#serveGuests(dt));

    this.host = null;
    this.running = false;
    this.lastFrame = 0;
    this.snapshot = null;
    this.paused = false;
    this.onPauseChange = () => {};

    this._onResize = () => this.renderer.onResize();
    window.addEventListener('resize', this._onResize);
  }

  /**
   * Starting a match does real work — building the world also builds the nav
   * graph, which is the most expensive thing that happens anywhere — so it is
   * reported step by step like boot is.
   */
  /**
   * @param {object} settings lobby settings
   * @param {BootProgress} progress
   * @param {Host} [host] an already-built host. Hosting and joining need to
   *   make the connection before a match exists, so main.js builds those and
   *   hands them in; solo still builds its own LocalHost here.
   */
  async start(settings, progress = BootProgress.silent(), host = null) {
    this.settings = settings;
    this.sound.unlock(); // first, while the tap that started this still counts

    this.host = host ?? await progress.run('Building world and nav graph', () =>
      new LocalHost({ content: this.content, ...settings }));

    // A client plays the host's map, which is not necessarily the one its own
    // lobby had selected.
    const mapId = this.host.settings?.mapId ?? settings.mapId;
    const mapDoc = this.content.maps[mapId];

    await progress.run('Building arena geometry', () =>
      this.renderer.loadArena(mapDoc, this.host.arena, this.content));

    this.headScale = this.host.rules.headScale;
    this.mapDoc = mapDoc;
    if (this.host.snapshot().mom) await progress.run('Starting the Suburban', () => this.sound.prepareMom());

    this.snapshot = this.host.snapshot();
    // Face the way we were spawned. Read off the snapshot rather than out of
    // the World, because a client that joined someone else's game has no
    // World to read — only whatever the host has told it so far.
    const me = this.snapshot.actors.find((a) => a.id === this.host.localActorId);
    if (me) this.input.setLook(me.yaw, 0);
    // Neither rejects: a model that fails to download leaves its fighter or
    // weapon built from boxes instead.
    await progress.run('Loading fighter and weapon models', () => Promise.all([
      preloadCharacterModel(),
      preloadWeaponModels(this.content.weapons),
    ]));
    await progress.run('Spawning fighters', () =>
      this.renderer.syncActors(this.snapshot, this.host.localActorId, this.headScale));

    this.hud.setMessage('');
    this.hudRoot.hidden = false;

    this.running = true;
    this.paused = false;
    this.lastFrame = performance.now();
    this.#takeControl();
    requestAnimationFrame(this.#frame);
  }

  stop() {
    this.running = false;
    this.hudRoot.hidden = true;
    this.sound.stop();
    this.#letGo();
    this.renderer.clearArena();
    this.host = null;
  }

  #onPointerLost() {
    if (!this.running) return;
    this.paused = true;
    // Or the host keeps you running in whatever direction you last pushed.
    if (!this.host.isAuthority) this.host.sendCommand({ forward: 0, strafe: 0 });
    this.sound.pause();
    this.#letGo();
    this.onPauseChange(true);
  }

  resume() {
    this.paused = false;
    this.onPauseChange(false);
    this.lastFrame = performance.now();
    this.sound.unlock();
    this.#takeControl();
  }

  /**
   * Your pause is not everybody's. With guests in the match it carries on while
   * you are in the menu or another app, and your fighter just stands there.
   */
  #serveGuests(dt) {
    if (!this.running || !this.paused || !this.host?.peers?.size) return;
    this.host.sendCommand({ forward: 0, strafe: 0 });
    // In small bites, so a slow timer does not leave a backlog to race through.
    for (let left = Math.min(dt, 1); left > 0; left -= 0.1) this.host.update(Math.min(left, 0.1));
    this.host.drainEvents(); // which is also what queues them for the guests
  }

  /** Mouse gets captured; thumbs get their buttons and as much screen as we can. */
  #takeControl() {
    const touch = this.lastPointer === 'touch';
    this.input.touchMode = touch;
    this.hud.touch = touch;
    document.body.classList.toggle('touch-play', touch);
    this.touch.setVisible(touch);
    this.trigger.reset();
    this.input.autoFire = false;
    if (!touch) { this.input.requestLock(); return; }
    this.#goFullscreen();
  }

  #goFullscreen() {
    this.fullscreenAsked = !!navigator.userActivation?.isActive;
    // iPhones allow neither, and the game is fine without.
    document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })
      .then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
  }

  #letGo() {
    this.input.touchMode = false;
    this.input.autoFire = false;
    this.touch.setVisible(false);
    this.input.releaseLock();
  }

  /**
   * The simulation climbs a stair in a single tick, which through your eyes is
   * the whole house dropping by a step. Let the view catch up over a few frames.
   * Jumps, falls, ladders and respawns are left exactly as they are.
   */
  #stairs(y, me, dt) {
    const rise = y - (this.lastEyeY ?? y);
    this.lastEyeY = y;
    if (!me?.alive) this.stairLag = 0;
    else if (me.grounded && Math.abs(rise) < 0.6) this.stairLag = (this.stairLag ?? 0) - rise;
    this.stairLag = Math.max(-0.7, Math.min(0.7, (this.stairLag ?? 0) * Math.exp(-dt * 13)));
    return this.stairLag;
  }

  /** New settings from the CONTROLS screen. */
  setControls(controls) {
    this.input.controls = controls;
    this.sound.setVolume(controls.volume);
    this.touch.layout();
  }

  /**
   * Auto-fire is for thumbs, which are already busy. It holds off while Mom is
   * home, because a gunshot gets you grounded and it would not be your idea.
   */
  #autoFire(dt) {
    const mode = this.input.controls.autoFire;
    const me = this.snapshot.actors.find((a) => a.id === this.host.localActorId);
    const byId = (id) => this.host.weaponById?.(id) ?? this.content.weapons[id];
    this.input.carry(me?.loadout ?? [], me?.weapon, byId);
    const allowed = this.input.touchMode && this.eye && me?.alive && mode !== 'off'
      && (mode === 'always' || this.input.aiming)
      && this.snapshot.match?.state === 'active' && this.snapshot.mom?.phase !== 'home';
    const weapon = me ? byId(me.weapon) : null;
    const target = allowed ? enemyUnderCrosshair({
      snapshot: this.snapshot, localId: me.id, weapon, arena: this.host.arena,
      eye: this.eye, yaw: this.input.yaw, pitch: this.input.pitch, characters: this.content.characters,
    }) : null;
    this.input.autoFire = !!allowed && this.trigger.step(dt, !!target, weapon, me.charge);
    this.hud.setOnTarget(!!target);
  }

  #frame = (now) => {
    if (!this.running) return;
    requestAnimationFrame(this.#frame);

    const dt = Math.min((now - this.lastFrame) / 1000, 0.1);
    this.lastFrame = now;
    if (this.paused) { this.#serveGuests(dt); return; }

    this.#autoFire(dt);
    const command = this.input.takeCommand();
    this.host.sendCommand(command);
    this.host.update(dt);

    this.snapshot = this.host.snapshot();
    this.#consumeEvents(this.host.drainEvents());

    this.renderer.syncActors(this.snapshot, this.host.localActorId, this.headScale);
    this.renderer.applyFaces(this.host.faces);
    this.#updateViews(dt);
    this.#drawFrame(dt, now);
  };

  #updateViews(dt) {
    const alpha = this.host.alpha;
    const drawnAt = new Map();
    for (const actor of this.snapshot.actors) {
      const view = this.renderer.actorViews.get(actor.id);
      if (!view) continue;
      // Interpolate between the last two sim ticks so motion stays smooth
      // even though the simulation only moves 60 times a second.
      const pos = {
        x: actor.prevPos.x + (actor.pos.x - actor.prevPos.x) * alpha,
        y: actor.prevPos.y + (actor.pos.y - actor.prevPos.y) * alpha,
        z: actor.prevPos.z + (actor.pos.z - actor.prevPos.z) * alpha,
      };
      drawnAt.set(actor.id, pos);
      view.setStatus?.(actor.effects, this.content.effects);
      view.update(actor, pos, dt);
    }
    this.renderer.effects.syncRockets(this.snapshot.projectiles);
    this.renderer.effects.syncDeployables(this.snapshot.deployables, this.content.deployables);
    this.renderer.effects.syncPickups(this.snapshot.pickups, this.content.weapons);
    this.renderer.effects.update(dt);
    this.renderer.arenaView?.update(this.snapshot.time);
    this.renderer.momView?.update(this.snapshot, this.host.localActorId, dt);
    this.renderer.swingView?.update(this.snapshot, drawnAt, dt);
  }

  #drawFrame(dt, now) {
    const me = this.snapshot.actors.find((a) => a.id === this.host.localActorId);
    // Through the host, so a patched weapon draws and reads as the patched
    // one — the view model and the ammo panel both key off this.
    const weapon = me ? this.host.weaponById?.(me.weapon) ?? this.content.weapons[me.weapon] : null;
    this.renderer.viewModel.setWeapon(weapon);
    // No floating gun while you wait to respawn, or once it is in the oven.
    this.renderer.viewModel.root.visible = !!me?.alive && !!weapon;

    const character = this.content.characters[me?.characterId ?? this.settings.characterId];
    const eyeHeight = character.hitbox.eyeHeight;
    const alpha = this.host.alpha;
    const speed = me ? Math.hypot(me.vel.x, me.vel.z) : 0;

    const pos = me
      ? {
        x: me.prevPos.x + (me.pos.x - me.prevPos.x) * alpha,
        y: me.prevPos.y + (me.pos.y - me.prevPos.y) * alpha + eyeHeight,
        z: me.prevPos.z + (me.pos.z - me.prevPos.z) * alpha,
      }
      : { x: 0, y: 2, z: 0 };

    this.eye = { ...pos }; // where shots really come from
    pos.y += this.#stairs(pos.y, me, dt);
    this.sound.followMom(this.snapshot, { position: pos, yaw: this.input.yaw }, this.mapDoc.driveway);

    // A touch of FOV with speed, the classic sense-of-pace trick. Aiming
    // pulls it in hard, and the ease is what sells the movement — snapping
    // the FOV reads as a glitch rather than a rifle coming up.
    const { aiming } = this.input;
    // A weapon may bring its own sight picture; a scope zooms harder than
    // the generic 52 ever should.
    const adsFov = weapon?.view?.adsFov ?? 52;
    const targetFov = aiming ? adsFov : 95 + Math.min(speed / 10, 1.4) * 6;
    this.adsFov = this.adsFov ?? targetFov;
    this.adsFov += (targetFov - this.adsFov) * Math.min(1, dt * 14);
    const fov = this.adsFov;

    this.renderer.viewModel.setAim?.(aiming, dt);
    this.renderer.viewModel.setReload?.(!!me?.reloading, dt);
    this.renderer.viewModel.setCharge?.(me?.charge ?? 0);
    this.renderer.viewModel.update(dt, speed, this.input.takeLookDelta(), me?.grounded ?? true);
    // "Fixed an issue where players could see" is a rule, so the fog follows
    // the rule bag rather than the map.
    this.renderer.setFog?.(this.host.rules?.fogDensity ?? 0);
    this.renderer.render(dt, { position: pos, yaw: this.input.yaw, pitch: this.input.pitch, fov });

    this.hud.update(this.snapshot, this.host.localActorId, weapon, now);
    this.hud.updateMom(this.snapshot, this.host.localActorId, this.host.arena.doc);
    this.hud.updateSwing(this.snapshot, this.host.localActorId, this.host.arena.swings);
    const over = this.snapshot.match.state === 'over';
    const hosting = !('connected' in this.host); // a guest cannot restart the match
    if (this.input.touchMode) {
      this.touch.update({
        inviting: this.host.peers?.size === 0, me, weapons: (id) => this.content.weapons[id], canRematch: over && hosting, useReady: this.hud.useReady,
      });
    }
    this.hud.setScoreboardVisible(
      this.input.scoreboardHeld || this.snapshot.match.state === 'over',
      this.snapshot, this.host.localActorId,
    );

    if (this.snapshot.match.state === 'over') {
      const winner = this.snapshot.match.standings[0];
      this.hud.setMessage(
        `<strong>${winner?.id === this.host.localActorId ? 'YOU WIN' : `${winner?.name ?? '—'} WINS`}</strong>`
        + (this.input.touchMode ? '' : '<small>press R for a rematch</small>'), 'big');
    } else if (this.host.sinceSnapshot > 3) {
      this.hud.setMessage('<strong>WAITING FOR THE HOST</strong><small>they may have switched to another app</small>');
    } else if (me && !me.alive) {
      const wait = Math.max(0, me.respawnAt - this.snapshot.time);
      this.hud.setMessage(`<strong>RESPAWNING</strong><small>${wait.toFixed(1)}s</small>`);
    } else if (this.input.wantsLock && !this.input.active) {
      this.hud.setMessage('<strong>CLICK TO PLAY</strong>');
    } else {
      this.hud.setMessage('');
    }
  }

  /** Translate simulation events into sound, sparks and HUD reactions. */
  #consumeEvents(events) {
    const localId = this.host.localActorId;
    for (const event of events) {
      switch (event.type) {
        case 'shot': {
          const weapon = this.host.weaponById?.(event.weapon) ?? this.content.weapons[event.weapon];
          const tracer = weapon?.tracer;
          if (event.kind === 'beam') {
            // A beam refreshes one lasting shape per shooter rather than
            // leaving a tracer behind every tick.
            if (event.point) {
              this.renderer.effects.addBeam(
                event.shooter, event.origin, event.point,
                tracer?.color ?? '#9fe9ff',
                Math.max(0.06, (weapon?.fire?.tickSec ?? 0.05) * 2.2),
                tracer?.width ?? 0.035,
              );
            }
            if (event.point && !event.hitActor && Math.random() < 0.35) {
              this.renderer.effects.addImpact(event.point, event.normal, { count: 2 });
            }
            break;
          }
          // A swing has no tracer and no muzzle flash; the view model's kick
          // is the whole tell.
          if (event.kind === 'melee') break;
          if (tracer && event.point) {
            this.renderer.effects.addTracer(event.origin, event.point, tracer.color, tracer.life);
          }
          if (event.point && !event.hitActor) {
            this.renderer.effects.addImpact(event.point, event.normal, { count: 5 });
          }
          if (event.shooter === localId) this.renderer.viewModel.onFire();
          break;
        }
        case 'fire':
          // A charged shot kicks harder, so the recoil reads the wind-up back.
          if (event.shooter === localId) this.renderer.viewModel.onFire(event.charge ?? 0);
          break;
        case 'reloadEnd':
          // Only the last shell of a single-round reload gets the thunk.
          if (event.id === localId && event.done) this.renderer.viewModel.onReloadDone?.();
          break;
        case 'momGrounded':
          this.hud.addNote(`${event.id === localId ? 'You' : event.name} got grounded (${event.reason})`);
          break;
        case 'patchNote':
          this.hud.showPatchNote(event);
          break;
        case 'heal': {
          // Explosions heal: the same flash the victim gets, in a kinder colour.
          const view = this.renderer.actorViews.get(event.actor);
          view?.flashHit();
          break;
        }
        case 'explosion':
          this.renderer.effects.addExplosion(event.point, event.radius);
          this.#shakeFrom(event.point, event.radius);
          break;
        case 'damage': {
          const view = this.renderer.actorViews.get(event.victim);
          view?.flashHit();
          if (event.attacker === localId && event.victim !== localId) this.hud.showHitMarker(false);
          if (event.victim === localId) this.hud.flashDamage();
          break;
        }
        case 'kill':
          this.hud.addKill(event, localId);
          if (event.attacker === localId && event.victim !== localId) this.hud.showHitMarker(true);
          break;
        case 'projectileEnd':
          if (event.hit === 'world' && event.pos) {
            this.renderer.effects.addImpact(event.pos, event.normal, { count: 3 });
          }
          break;
        default:
          break;
      }
    }
  }

  #shakeFrom(point, radius) {
    const me = this.snapshot.actors.find((a) => a.id === this.host.localActorId);
    if (!me) return;
    const dist = Math.hypot(me.pos.x - point.x, me.pos.y - point.y, me.pos.z - point.z);
    const falloff = Math.max(0, 1 - dist / (radius * 3));
    if (falloff > 0) this.renderer.addShake(falloff * 1.1);
  }

  restart() {
    this.host?.restart();
    this.hud.killFeed.length = 0;
  }

  dispose() {
    this.running = false;
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('pointerdown', this._onPointer, true);
    document.removeEventListener('visibilitychange', this._onHidden);
    window.removeEventListener('pointerup', this._onTap, true);
    this._stopHidden();
    this.touch.dispose();
    this.input.dispose();
    this.renderer.dispose();
  }
}
