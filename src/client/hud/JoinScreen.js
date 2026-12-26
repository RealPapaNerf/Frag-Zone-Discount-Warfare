/**
 * What somebody sees when they open an invite link: which match they are
 * headed for and how it is going, and nothing else to choose. The lobby is for
 * people who want to set something up.
 */
export class JoinScreen {
  constructor(root) {
    this.root = root;
    this.onCancel = () => {};
  }

  show(room) {
    this.root.hidden = false;
    this.root.innerHTML = '<div class="join-card"><h2>JOINING YOUR FRIEND</h2><div class="join-room"></div>'
      + '<div class="join-spin"></div><p class="join-status" role="status"></p><button class="ghost">CANCEL</button></div>';
    this.root.querySelector('.join-room').textContent = room;
    this.root.querySelector('button').onclick = () => this.onCancel();
  }

  setStatus(text, stuck = false) {
    const el = this.root.querySelector('.join-status');
    if (el) el.textContent = text;
    this.root.querySelector('.join-spin')?.toggleAttribute('hidden', stuck);
  }

  hide() { this.root.hidden = true; this.root.innerHTML = ''; }
}
