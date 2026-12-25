import { AUTO_FIRE, KEY_ACTIONS, bindKey, cleanControls } from '../controls.js';

/** The CONTROLS screen, from the lobby or from pause. Every change applies at once. */
export class ControlsMenu {
  constructor(root, controls) {
    this.root = root;
    this.controls = controls;
    this.onChange = () => {};
    this.onEditLayout = async () => null;
    this.onClose = () => {};
    this.root.hidden = true;
    this._onKey = (e) => this.#capture(e);
  }

  get open() { return !this.root.hidden; }

  show() {
    this.root.hidden = false;
    this.#draw();
    window.addEventListener('keydown', this._onKey, true);
  }

  hide() {
    this.waiting = null;
    this.root.hidden = true;
    window.removeEventListener('keydown', this._onKey, true);
    this.onClose();
  }

  #set(patch) {
    this.controls = cleanControls({ ...this.controls, ...patch });
    this.onChange(this.controls);
  }

  #draw() {
    const c = this.controls;
    const slider = (key, label, min, max) => `
      <label class="field c-field"><span>${label}</span>
        <input type="range" data-c="${key}" min="${min * 100}" max="${max * 100}" step="5" value="${c[key] * 100}">
        <output>${Math.round(c[key] * 100)}%</output></label>`;
    this.root.innerHTML = `
      <div class="menu-card c-card">
        <div class="c-head"><h2>CONTROLS</h2><button class="primary" id="c-done">DONE</button></div>
        <div class="menu-body">
          <div class="menu-col">
            <span class="group-label">Touch screen</span>
            <button id="c-layout" class="c-wide">MOVE THE BUTTONS</button>
            <label class="field c-field"><span>Auto-fire</span>
              <select id="c-auto">${Object.entries(AUTO_FIRE).map(([id, name]) =>
                `<option value="${id}"${id === c.autoFire ? ' selected' : ''}>${name}</option>`).join('')}</select></label>
            ${slider('touch', 'Look speed', 0.2, 4)}
            <label class="toggle"><input type="checkbox" data-t="aimHold"${c.aimHold ? ' checked' : ''}><span>Hold Aim instead of tapping it</span></label>
            <label class="toggle"><input type="checkbox" data-t="crouchHold"${c.crouchHold ? ' checked' : ''}><span>Hold Crouch instead of tapping it</span></label>
            <span class="group-label c-gap">Everywhere</span>
            ${slider('mouse', 'Mouse speed', 0.2, 4)}
            ${slider('aimLook', 'While aiming', 0.2, 1.5)}
            ${slider('volume', 'Volume', 0, 1)}
          </div>
          <div class="menu-col">
            <span class="group-label">Keyboard <i>press one, then the new key</i></span>
            <div class="c-keys">${Object.entries(KEY_ACTIONS).map(([id, name]) => `
              <span>${name}</span><button data-k="${id}" class="${this.waiting === id ? 'waiting' : ''}">${
                this.waiting === id ? 'PRESS A KEY' : c.keys[id].map(keyName).join(' / ') || 'NONE'}</button>`).join('')}
            </div>
            <button id="c-reset" class="c-wide c-gap">RESET EVERYTHING</button>
          </div>
        </div>
      </div>`;
    const $ = (sel) => this.root.querySelector(sel);
    $('#c-done').onclick = () => this.hide();
    $('#c-reset').onclick = () => { this.controls = cleanControls({}); this.onChange(this.controls); this.#draw(); };
    $('#c-auto').onchange = (e) => this.#set({ autoFire: e.target.value });
    $('#c-layout').onclick = async () => {
      this.root.hidden = true;
      const layout = await this.onEditLayout();
      this.root.hidden = false;
      if (layout) this.#set({ layout });
    };
    for (const el of this.root.querySelectorAll('[data-c]')) {
      el.oninput = () => {
        this.#set({ [el.dataset.c]: Number(el.value) / 100 });
        el.nextElementSibling.textContent = `${el.value}%`;
      };
    }
    for (const el of this.root.querySelectorAll('[data-t]')) el.onchange = () => this.#set({ [el.dataset.t]: el.checked });
    for (const el of this.root.querySelectorAll('[data-k]')) {
      el.onclick = () => { this.waiting = el.dataset.k; el.blur(); this.#draw(); };
    }
  }

  #capture(e) {
    if (!this.waiting) return;
    e.preventDefault();
    e.stopPropagation();
    // Escape always lets go of the mouse, and the digits always pick weapons.
    if (e.code !== 'Escape' && !/^Digit[1-9]$/.test(e.code)) {
      this.#set({ keys: bindKey(this.controls.keys, this.waiting, e.code) });
    }
    this.waiting = null;
    this.#draw();
  }
}

function keyName(code) {
  return code.replace(/^Key|^Digit/, '').replace(/^Arrow/, '').replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[&<>"]/g, '').toUpperCase();
}
