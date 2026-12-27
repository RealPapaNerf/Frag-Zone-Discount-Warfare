/**
 * The room: where everybody gathers before the match. The host sees the link to
 * send, who has arrived, and the button that starts it. A guest who opened that
 * link sees the same list and waits. Nothing else to choose here; the lobby is
 * for setting a match up.
 */
export class RoomScreen {
  constructor(root) {
    this.root = root;
    this.onCancel = () => {};
    this.onStart = () => {};
    this.onShare = () => {};
    this.onCopy = async () => false;
  }

  /**
   * @param {object} options
   * @param {string} options.room
   * @param {boolean} [options.hosting]
   * @param {string} [options.inviteUrl]  shown to the host, to send
   */
  show({ room, hosting = false, inviteUrl = '' }) {
    this.hosting = hosting;
    this.root.hidden = false;
    this.root.innerHTML = `
      <div class="join-card">
        <h2></h2>
        <div class="join-room"></div>
        <div class="room-invite" ${hosting ? '' : 'hidden'}>
          <span>Send this link. Whoever opens it lands in this room.</span>
          <a class="room-link"></a>
          <div class="room-invite-buttons">
            <button class="room-share" ${navigator.share ? '' : 'hidden'}>SHARE</button>
            <button class="room-copy">COPY</button>
          </div>
        </div>
        <ul class="room-players" hidden></ul>
        <div class="join-spin"></div>
        <p class="join-status" role="status"></p>
        <div class="room-actions">
          <button class="primary room-start" ${hosting ? '' : 'hidden'}>START THE FIGHT</button>
          <button class="ghost room-cancel">${hosting ? 'CLOSE THE ROOM' : 'CANCEL'}</button>
        </div>
      </div>`;
    const $ = (q) => this.root.querySelector(q);
    $('.join-room').textContent = room;
    this.setTitle(hosting ? 'YOUR ROOM' : 'JOINING YOUR FRIEND');
    const link = $('.room-link');
    link.textContent = link.href = inviteUrl;
    const copy = $('.room-copy');
    copy.onclick = async () => {
      // It is a real link, so holding it brings up the browser's own Copy.
      copy.textContent = await this.onCopy() ? 'COPIED ✓' : 'HOLD THE LINK, THEN COPY';
      setTimeout(() => { copy.textContent = 'COPY'; }, 2500);
    };
    link.onclick = (e) => { e.preventDefault(); copy.click(); };
    $('.room-share').onclick = () => this.onShare();
    $('.room-start').onclick = () => this.onStart();
    $('.room-cancel').onclick = () => this.onCancel();
    if (hosting) this.setSpinning(false);
  }

  get shown() { return !this.root.hidden; }

  setTitle(text) {
    const el = this.root.querySelector('h2');
    if (el) el.textContent = text;
  }

  /** @param {boolean} [stuck] nothing is going to happen without the player doing something */
  setStatus(text, stuck = false) {
    const el = this.root.querySelector('.join-status');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('bad', stuck);
    if (!this.hosting) this.setSpinning(!stuck);
  }

  setSpinning(on) {
    this.root.querySelector('.join-spin')?.toggleAttribute('hidden', !on);
  }

  /** @param {Array<{name: string, host?: boolean, you?: boolean}>} players */
  setPlayers(players) {
    const list = this.root.querySelector('.room-players');
    if (!list) return;
    list.hidden = !players.length;
    list.replaceChildren(...players.map((p) => {
      const li = document.createElement('li');
      li.textContent = p.name;
      const tags = [p.host ? 'host' : '', p.you ? 'you' : ''].filter(Boolean).join(' · ');
      if (tags) {
        const tag = document.createElement('i');
        tag.textContent = tags;
        li.append(tag);
      }
      return li;
    }));
  }

  hide() { this.root.hidden = true; this.root.innerHTML = ''; }
}
