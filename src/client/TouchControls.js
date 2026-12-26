import { BUTTONS, defaultLayout, isHidden, layoutUnit, placeButton, spotAt } from './controls.js';

/**
 * Thumbs. A stick, a set of buttons, and everywhere else is for looking.
 *
 * Fire and Aim also look while held, so one thumb can shoot and track. The same
 * buttons are what the layout editor moves about, so what you arrange is what
 * you play with.
 */
const art = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const BULLET = art('<path d="M7 20l-3-3 9-9 3 3zM13 8c2-3 5-4 7-4 0 2-1 5-4 7M6 15l3 3"/>');
const ICONS = {
  fire: BULLET,
  fireLeft: BULLET,
  aim: art('<circle cx="12" cy="12" r="7"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/>'),
  jump: art('<path d="M5 13l7-7 7 7M5 20l7-7 7 7"/>'),
  crouch: art('<path d="M5 4l7 7 7-7M5 11l7 7 7-7M4 21h16"/>'),
  reload: art('<path d="M20 12a8 8 0 1 1-3-6.2M20 3v5h-5"/>'),
  swap: art('<path d="M4 8h14l-4-4M20 16H6l4 4"/>'),
  melee: art('<path d="M20 3L9 14l2 2L21 6zM9 14l-2-1M11 16l1 2M8 16l-5 5"/>'),
  lethal: art('<circle cx="11" cy="15" r="6"/><path d="M11 9V6h4M15 6l3-3M19 7l2 1"/>'),
  use: art('<path d="M8 12V5a1.5 1.5 0 0 1 3 0v6V4a1.5 1.5 0 0 1 3 0v7V6a1.5 1.5 0 0 1 3 0v8c0 4-2 7-6 7-3 0-4-1-6-5l-1-3c1-1 2-1 3 1z"/>'),
  scores: art('<path d="M5 20V10M12 20V4M19 20v-7"/>'),
  pause: art('<path d="M8 5v14M16 5v14"/>'),
};
/** Buttons a thumb may slide off to look around without letting go. */
const LOOKS = new Set(['fire', 'fireLeft', 'aim', 'melee', 'lethal']);
const DEADZONE = 0.18;
/** Push the stick this far past its rim and it stays there: hands-free running. */
const LOCK_AT = 1.55;

export class TouchControls {
  /** @param input the Input this feeds */
  constructor(root, input) {
    this.root = root;
    this.input = input;
    this.onPause = () => {};
    this.onRematch = () => {};
    this.onInvite = () => {};
    this.touches = new Map(); // pointerId -> {id, x, y}
    this.editing = null;
    this.cards = '';
    this.#build();
    this._onResize = () => this.layout();
    window.addEventListener('resize', this._onResize);
  }

  #build() {
    this.root.innerHTML = `
      <div class="t-area" id="t-area">
        ${Object.keys(BUTTONS).map((id) => `<div class="t-btn t-${id}" data-t="${id}" role="button" aria-label="${BUTTONS[id].name}">${
          id === 'stick' ? '<i class="t-lock"></i><i class="t-knob"></i>' : ICONS[id] ?? ''}</div>`).join('')}
        <button class="t-rematch" hidden>REMATCH</button>
        <button class="t-invite" hidden>INVITE A FRIEND</button>
      </div>
      <div class="t-rotate">Turn your phone sideways</div>`;
    this.area = this.root.querySelector('#t-area');
    this.el = Object.fromEntries([...this.root.querySelectorAll('[data-t]')].map((e) => [e.dataset.t, e]));
    this.knob = this.root.querySelector('.t-knob');
    this.rematch = this.root.querySelector('.t-rematch');
    this.rematch.onclick = () => this.onRematch();
    this.invite = this.root.querySelector('.t-invite');
    this.invite.onclick = () => this.onInvite();

    this.area.addEventListener('pointerdown', (e) => this.#down(e));
    this.area.addEventListener('pointermove', (e) => this.#move(e));
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.area.addEventListener(type, (e) => this.#up(e));
    }
    // Stops the long-press magnifier and the mouse events a tap turns into.
    this.area.addEventListener('touchstart', (e) => {
      if (e.target !== this.rematch && e.target !== this.invite) e.preventDefault();
    }, { passive: false });
    this.area.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  setVisible(visible) {
    this.root.hidden = !visible;
    if (!visible) this.releaseAll();
    else this.layout();
  }

  /** Put every button where the settings, or the draft being edited, says. */
  layout() {
    const { width, height } = this.area.getBoundingClientRect();
    if (!width) return;
    const spots = this.editing ?? this.input.controls.layout;
    for (const [id, el] of Object.entries(this.el)) {
      const spot = spots[id];
      const at = placeButton(id, spot, width, height);
      el.style.left = `${at.x}px`;
      el.style.top = `${at.y}px`;
      el.style.setProperty('--size', `${at.size}px`);
      const hidden = this.editing ? spot.hidden : isHidden(id, this.input.controls);
      el.style.opacity = hidden ? (this.editing ? 0.25 : 0) : spot.alpha;
      el.classList.toggle('t-off', hidden && !this.editing);
    }
  }

  // --- playing ---------------------------------------------------------------

  #down(e) {
    if (e.target === this.rematch || e.target === this.invite) return;
    e.preventDefault();
    const el = e.target.closest('[data-t]');
    if (this.editing) { this.#pick(e, el); return; }
    const id = el?.dataset.t ?? 'look';
    // One thumb per stick: a palm landing on it must not steal the first.
    if (id === 'stick' && [...this.touches.values()].some((t) => t.id === 'stick')) return;
    try { this.area.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    this.touches.set(e.pointerId, { id, x: e.clientX, y: e.clientY });
    el?.classList.add('on');

    const pad = this.input.pad;
    const { aimHold, crouchHold } = this.input.controls;
    if (id === 'stick') { this.#lockRun(false); this.#stick(e); }
    if (id === 'aim') pad.aim = aimHold || !pad.aim;
    if (id === 'crouch') pad.crouch = crouchHold || !pad.crouch;
    if (id === 'jump') { this.input.press('jump'); if (!crouchHold) pad.crouch = false; }
    if (id === 'reload' || id === 'use' || id === 'swap') this.input.press(id);
    if (id === 'melee' || id === 'lethal') this.input.quick(id, true);
    if (id === 'pause') { this.releaseAll(); this.onPause(); return; }
    const card = e.target.closest('[data-slot]');
    if (card) this.input.weaponSlot = Number(card.dataset.slot);
    this.#sync();
  }

  #move(e) {
    if (this.editing) { this.#drag(e); return; }
    const touch = this.touches.get(e.pointerId);
    if (!touch) return;
    if (touch.id === 'stick') { this.#stick(e); return; }
    if (touch.id === 'look' || LOOKS.has(touch.id)) {
      this.input.look(e.clientX - touch.x, e.clientY - touch.y, 'touch');
    }
    touch.x = e.clientX;
    touch.y = e.clientY;
  }

  #up(e) {
    if (this.editing) { this.dragging = null; return; }
    const touch = this.touches.get(e.pointerId);
    if (!touch) return;
    this.touches.delete(e.pointerId);
    const { pad } = this.input;
    if (touch.id === 'stick' && !this.running) this.#centre();
    if (touch.id === 'aim' && this.input.controls.aimHold) pad.aim = false;
    if (touch.id === 'crouch' && this.input.controls.crouchHold) pad.crouch = false;
    if (touch.id === 'melee' || touch.id === 'lethal') this.input.quick(touch.id, false);
    this.#sync();
  }

  #held(...ids) { return [...this.touches.values()].some((t) => ids.includes(t.id)); }

  #sync() {
    const { pad } = this.input;
    pad.fire = this.#held('fire', 'fireLeft');
    pad.jump = this.#held('jump');
    pad.scoreboard = this.#held('scores');
    for (const [id, el] of Object.entries(this.el)) {
      el.classList.toggle('on', this.#held(id) || (id === 'aim' && pad.aim) || (id === 'crouch' && pad.crouch));
    }
  }

  #stick(e) {
    const box = this.el.stick.getBoundingClientRect();
    const rim = box.width / 2;
    let x = (e.clientX - box.left - rim) / rim;
    let y = (e.clientY - box.top - rim) / rim;
    const far = Math.hypot(x, y);
    this.#lockRun(-y > LOCK_AT && Math.abs(x) < 0.7);
    if (this.running) { x = 0; y = -1; } else if (far > 1) { x /= far; y /= far; }
    this.input.pad.forward = far < DEADZONE ? 0 : -y;
    this.input.pad.strafe = far < DEADZONE ? 0 : x;
    this.knob.style.transform = `translate(${x * rim * 0.62}px, ${y * rim * 0.62}px)`;
  }

  #lockRun(running) {
    this.running = running;
    this.el.stick.classList.toggle('running', running);
  }

  #centre() {
    this.input.pad.forward = 0;
    this.input.pad.strafe = 0;
    this.knob.style.transform = '';
  }

  /** Let go of everything: pausing, dying, or the screen being taken away. */
  releaseAll() {
    this.input.quickDown = null;
    this.input.quickReturn = null;
    this.touches.clear();
    this.#lockRun(false);
    this.#centre();
    this.input.pad.aim = false;
    this.input.pad.crouch = false;
    this.#sync();
  }

  /** Once a frame while playing: weapon cards, and which buttons apply. */
  update({ me, weapons, canRematch, useReady, inviting }) {
    if (me && !me.alive && this.wasAlive) this.releaseAll();
    this.wasAlive = !!me?.alive;
    this.rematch.hidden = !canRematch;
    this.invite.hidden = !inviting || canRematch;
    const loadout = me?.loadout ?? [];
    this.el.melee.classList.toggle('t-none', this.input.quickSlot('melee') < 0);
    this.el.lethal.classList.toggle('t-none', this.input.quickSlot('lethal') < 0);
    for (const id of ['aim', 'reload', 'fire', 'fireLeft']) this.el[id].classList.toggle('t-none', this.input.unarmed);
    this.el.aim.classList.toggle('on', this.input.pad.aim);
    this.el.use.classList.toggle('ready', !!useReady);

    // Five cards at most, sliding along so the one in your hands is showing.
    const now = loadout.indexOf(me?.weapon);
    const first = Math.max(0, Math.min(now - 2, loadout.length - 5));
    const shown = loadout.slice(first, first + 5).map((id, i) => ({ slot: first + i, name: weapons(id)?.name ?? id }));
    const key = JSON.stringify([shown, now]);
    if (key === this.cards) return;
    this.cards = key;
    this.#drawCards(shown, now);
  }

  #drawCards(shown, now) {
    this.el.weapons.replaceChildren(...shown.map(({ slot, name }) => {
      const card = document.createElement('span');
      card.dataset.slot = slot;
      card.className = `t-card${slot === now ? ' held' : ''}`;
      card.textContent = name;
      return card;
    }));
  }

  // --- arranging -------------------------------------------------------------

  /** Open the layout editor. Resolves to a new layout, or null for Cancel. */
  edit() {
    this.releaseAll();
    const wasHidden = this.root.hidden;
    this.editing = structuredClone(this.input.controls.layout);
    this.root.hidden = false;
    this.root.classList.add('editing');
    this.cards = '';
    this.#drawCards(['Primary', 'Secondary', 'Launcher'].map((name, slot) => ({ slot, name })), 0);

    const panel = document.createElement('div');
    panel.className = 't-panel';
    panel.innerHTML = `
      <div class="t-panel-body">
        <div class="t-row"><button data-do="cancel">CANCEL</button><button data-do="reset">RESET</button><button data-do="confirm">CONFIRM</button></div>
        <div class="t-name"></div>
        <div class="t-tools">
          <div class="t-sliders">
            <label>Size <b data-out="scale"></b><input type="range" data-in="scale" min="50" max="200" step="5"></label>
            <label>Opacity <b data-out="alpha"></b><input type="range" data-in="alpha" min="10" max="100" step="5"></label>
            <label class="t-hide"><input type="checkbox" data-in="hidden"> Hide button</label>
          </div>
          <div class="t-nudge"><button data-n="0,1">▲</button><button data-n="-1,0">◀</button><button data-n="1,0">▶</button><button data-n="0,-1">▼</button></div>
        </div>
      </div>
      <button class="t-fold" aria-label="Fold this panel away">▲</button>`;
    this.root.append(panel);
    this.panel = panel;
    this.#select('aim');
    this.layout();

    const at = (sel) => panel.querySelector(sel);
    for (const input of panel.querySelectorAll('[data-in]')) {
      input.oninput = () => {
        const spot = this.editing[this.selected];
        if (input.type === 'checkbox') spot.hidden = input.checked;
        else spot[input.dataset.in] = Number(input.value) / 100;
        this.#select(this.selected);
        this.layout();
      };
    }
    for (const button of panel.querySelectorAll('[data-n]')) {
      button.onclick = () => {
        const [dx, dy] = button.dataset.n.split(',').map(Number);
        const { width, height } = this.area.getBoundingClientRect();
        const unit = layoutUnit(width, height);
        const p = placeButton(this.selected, this.editing[this.selected], width, height);
        this.#moveTo(p.x + dx * unit * 0.5, p.y - dy * unit * 0.5);
      };
    }
    at('.t-fold').onclick = () => {
      const folded = panel.classList.toggle('folded');
      at('.t-fold').textContent = folded ? '▼' : '▲';
    };

    return new Promise((resolve) => {
      const close = (result) => {
        this.editing = null;
        this.dragging = null;
        panel.remove();
        this.root.classList.remove('editing');
        for (const el of Object.values(this.el)) el.classList.remove('picked');
        this.root.hidden = wasHidden;
        this.cards = '';
        resolve(result);
      };
      at('[data-do=cancel]').onclick = () => close(null);
      at('[data-do=confirm]').onclick = () => close(this.editing);
      at('[data-do=reset]').onclick = () => {
        this.editing = defaultLayout();
        this.#select(this.selected);
        this.layout();
      };
    });
  }

  #select(id) {
    this.selected = id;
    const spot = this.editing[id];
    for (const [other, el] of Object.entries(this.el)) el.classList.toggle('picked', other === id);
    const at = (sel) => this.panel.querySelector(sel);
    at('.t-name').textContent = BUTTONS[id].name;
    for (const key of ['scale', 'alpha']) {
      const percent = Math.round(spot[key] * 100);
      at(`[data-in=${key}]`).value = percent;
      at(`[data-out=${key}]`).textContent = `${percent}%`;
    }
    at('[data-in=hidden]').checked = spot.hidden;
    at('.t-hide').style.visibility = BUTTONS[id].keep ? 'hidden' : '';
  }

  #pick(e, el) {
    if (!el) return;
    this.#select(el.dataset.t);
    const box = this.area.getBoundingClientRect();
    const p = placeButton(this.selected, this.editing[this.selected], box.width, box.height);
    // Keep hold of it where you grabbed it, rather than jumping its middle to you.
    this.dragging = { pointer: e.pointerId, dx: p.x - (e.clientX - box.left), dy: p.y - (e.clientY - box.top) };
    try { this.area.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
  }

  #drag(e) {
    if (this.dragging?.pointer !== e.pointerId) return;
    const box = this.area.getBoundingClientRect();
    this.#moveTo(e.clientX - box.left + this.dragging.dx, e.clientY - box.top + this.dragging.dy);
  }

  #moveTo(x, y) {
    const { width, height } = this.area.getBoundingClientRect();
    const half = placeButton(this.selected, this.editing[this.selected], width, height).size / 2;
    const px = Math.max(half, Math.min(width - half, x));
    const py = Math.max(half, Math.min(height - half, y));
    this.editing[this.selected] = spotAt(this.editing[this.selected], px, py, width, height);
    this.layout();
  }

  dispose() { window.removeEventListener('resize', this._onResize); }
}
