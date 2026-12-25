/**
 * Keyboard, mouse and thumbs into a command object. This is the only place that knows
 * about the DOM side of playing; the simulation just receives commands, which
 * is why a bot can produce the same thing.
 */

import { loadControls } from './controls.js';

/** After a quick melee or explosive, how long before the old weapon comes back. */
const QUICK_BACK_MS = 320;

export class Input {
  constructor(canvas, controls = loadControls()) {
    this.canvas = canvas;
    this.controls = controls;
    // Touch play has no pointer to lock, so it counts as playing on its own.
    this.touchMode = false;
    this.pad = { forward: 0, strafe: 0, jump: false, crouch: false, fire: false, aim: false, scoreboard: false };
    this.autoFire = false;
    // What you are carrying, for the quick melee and explosive buttons.
    this.carrying = { now: -1, melee: -1, lethal: -1 };
    this.unarmed = false;
    this.quickDown = null;
    this.quickReturn = null;
    this.keys = new Set();
    this.yaw = 0;
    this.pitch = 0;
    this.lookDelta = { x: 0, y: 0 };
    this.fire = false;
    this.aim = false;
    this.weaponSlot = null;
    this.switchDelta = 0;
    // Reload and use are edges, not held states: one press asks once,
    // however long the key stays down.
    this.reloadRequested = false;
    this.useRequested = false;
    this.jumpRequested = false;
    this.locked = false;
    this.onPause = () => {};
    this.enabled = true;

    this.#bind();
  }

  #bind() {
    const onKey = (event, down) => {
      if (!this.enabled) return;
      // Tab would move focus out of the canvas and Space would scroll.
      if (this.active && (event.code === 'Tab' || event.code === 'Space')) event.preventDefault();
      if (down) this.keys.add(event.code);
      else this.keys.delete(event.code);
      for (const kind of ['melee', 'lethal']) {
        if (this.controls.keys[kind].includes(event.code) && !event.repeat) this.quick(kind, down);
      }

      if (!down) return;
      // 1-9 pick a slot directly; the loadout can hold more than three now.
      if (/^Digit[1-9]$/.test(event.code)) {
        this.weaponSlot = Number(event.code.slice(5)) - 1;
      }
      if (this.controls.keys.swap.includes(event.code)) this.switchDelta = 1;
      if (this.held('reload')) this.reloadRequested = true;
      if (this.held('use')) this.useRequested = true;
    };

    this._onKeyDown = (e) => onKey(e, true);
    this._onKeyUp = (e) => onKey(e, false);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);

    this._onMouseMove = (e) => {
      if (!this.locked) return;
      this.look(e.movementX, e.movementY, 'mouse');
    };
    window.addEventListener('mousemove', this._onMouseMove);

    this._onMouseDown = (e) => {
      if (!this.locked) { if (this.wantsLock && e.target === this.canvas) this.requestLock(); return; }
      if (e.button === 0) this.fire = true;
      if (e.button === 2) this.aim = true;   // right button: down the sights
    };
    this._onMouseUp = (e) => {
      if (e.button === 0) this.fire = false;
      if (e.button === 2) this.aim = false;
    };
    window.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);

    // Without this the right button opens the browser menu mid-fight, which
    // also drops pointer lock.
    this._onContextMenu = (e) => { if (this.locked) e.preventDefault(); };
    window.addEventListener('contextmenu', this._onContextMenu);

    this._onWheel = (e) => {
      if (!this.locked) return;
      e.preventDefault();
      this.switchDelta += e.deltaY > 0 ? 1 : -1;
    };
    this.canvas.addEventListener('wheel', this._onWheel, { passive: false });

    this._onLockChange = () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) {
        this.keys.clear();
        this.fire = false;
        this.aim = false;
        this.quickDown = this.quickReturn = null;
        if (!this.touchMode) this.onPause();
      }
    };
    document.addEventListener('pointerlockchange', this._onLockChange);
  }

  /** Playing, as opposed to looking at a menu. */
  get active() { return this.locked || this.touchMode; }

  get aiming() { return this.active && !this.unarmed && (this.aim || this.pad.aim); }

  /** Turn by this many pixels of mouse or thumb. */
  look(dx, dy, kind) {
    const base = kind === 'touch' ? 0.0052 : 0.0022;
    const speed = base * this.controls[kind] * (this.aiming ? this.controls.aimLook : 1);
    this.yaw -= dx * speed;
    this.pitch -= dy * speed;
    const limit = Math.PI / 2 - 0.01;
    this.pitch = Math.max(-limit, Math.min(limit, this.pitch));
    this.lookDelta.x += dx * speed;
    this.lookDelta.y += dy * speed;
  }

  /** A tap on a button that asks for something once. */
  press(action) {
    if (action === 'swap') this.switchDelta = 1;
    else this[`${action}Requested`] = true;
  }

  quickSlot(kind) { return this.carrying[kind]; }

  /**
   * Keep up with what you are holding. A quick melee needs a melee weapon in
   * your loadout, and has to know what to put back in your hands afterwards.
   */
  carry(loadout, current, weaponById) {
    // Lose your gun down the sights and you would be left zoomed in, turning and
    // walking at half speed, with nothing on screen to say why.
    this.unarmed = loadout.length === 0;
    if (this.unarmed) this.pad.aim = false;
    const find = (test) => loadout.findIndex((id) => { const w = weaponById(id); return w && test(w); });
    this.carrying = {
      now: loadout.indexOf(current),
      melee: find((w) => w.fire.type === 'melee'),
      lethal: find((w) => w.fire.type === 'deploy' || (w.fire.type === 'projectile' && (w.bot?.minRange ?? 0) > 0)),
    };
  }

  /** Down: swap to it and use it. Up: finish the swing, then swap back. */
  quick(kind, down) {
    if (!down) {
      if (this.quickDown === kind) { this.quickDown = null; if (this.quickReturn) this.quickReturn.at = performance.now() + QUICK_BACK_MS; }
      return;
    }
    const slot = this.carrying[kind];
    if (slot < 0 || !this.active) return;
    const from = this.quickReturn?.slot ?? this.carrying.now;
    this.quickReturn = from === slot ? null : { slot: from, at: Infinity };
    this.quickDown = kind;
    this.quickFired = false;
    this.weaponSlot = slot;
  }

  requestLock() {
    if (this.touchMode) return;
    this.wantsLock = true;
    // Refused when the last click was too long ago, as after a slow join. The
    // next click asks again: see #bind.
    try { this.canvas.requestPointerLock?.()?.catch?.(() => {}); } catch { /* same */ }
  }

  releaseLock() {
    this.wantsLock = false;
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  held(action) {
    return this.controls.keys[action].some((code) => this.keys.has(code));
  }

  get scoreboardHeld() {
    return this.held('scoreboard') || this.pad.scoreboard;
  }

  /** Drain this frame's input into a command for the simulation. */
  takeCommand() {
    const { pad, active } = this;
    const forward = ((this.held('forward') ? 1 : 0) - (this.held('back') ? 1 : 0)) || pad.forward;
    const strafe = ((this.held('right') ? 1 : 0) - (this.held('left') ? 1 : 0)) || pad.strafe;
    if (this.weaponSlot === null && this.quickReturn && performance.now() >= this.quickReturn.at) {
      this.weaponSlot = this.quickReturn.slot;
      this.quickReturn = null;
    }
    // Even a tap shorter than a frame gets one pull of the trigger.
    const quick = this.quickDown !== null || (this.quickReturn !== null && !this.quickFired);
    if (quick) this.quickFired = true;

    const command = {
      forward,
      strafe,
      jump: this.held('jump') || pad.jump || this.jumpRequested,
      crouch: this.held('crouch') || pad.crouch,
      fire: active && (this.fire || pad.fire || quick || this.autoFire),
      aim: this.aiming,
      yaw: this.yaw,
      pitch: this.pitch,
      weaponSlot: this.weaponSlot,
      switchDelta: this.switchDelta,
      reload: this.reloadRequested && active,
      use: this.useRequested && active,
    };
    this.weaponSlot = null;
    this.switchDelta = 0;
    this.reloadRequested = false;
    this.useRequested = false;
    this.jumpRequested = false;
    return command;
  }

  /** Mouse movement since the last call, for weapon sway. */
  takeLookDelta() {
    const delta = { ...this.lookDelta };
    this.lookDelta.x = 0;
    this.lookDelta.y = 0;
    return delta;
  }

  setLook(yaw, pitch) {
    this.yaw = yaw;
    this.pitch = pitch;
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('mousemove', this._onMouseMove);
    window.removeEventListener('mousedown', this._onMouseDown);
    window.removeEventListener('mouseup', this._onMouseUp);
    window.removeEventListener('contextmenu', this._onContextMenu);
    this.canvas.removeEventListener('wheel', this._onWheel);
    document.removeEventListener('pointerlockchange', this._onLockChange);
  }
}
