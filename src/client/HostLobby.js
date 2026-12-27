import * as P from '../net/protocol.js';

/**
 * The room before the match: everyone who has arrived, waiting for the host to
 * press start.
 *
 * There is no World yet, so there is nothing to simulate and nobody is an actor.
 * A guest's hello is kept, and answered with who else is here. When the host
 * starts, each kept hello is handed to the PeerHost as though it had just been
 * said, and from then on this only passes arrivals straight through, so somebody
 * who turns up late goes into the match already running.
 */
export class HostLobby {
  constructor({ hostName = 'You', maxPlayers = 8 } = {}) {
    this.hostName = hostName;
    this.maxPlayers = maxPlayers;
    this.waiting = new Map(); // transport -> {name, hello}
    this.match = null;
    this.onRosterChange = () => {};
  }

  get started() { return !!this.match; }

  accept(transport) {
    if (this.match) { this.match.accept(transport); return; }

    transport.onMessage = (message) => {
      if (!message || typeof message !== 'object') return;
      if (message.t === P.T.bye) { this.#drop(transport); return; }
      if (message.t !== P.T.hello || this.waiting.has(transport)) return;
      if (message.v !== P.PROTOCOL_VERSION) {
        transport.send(P.full(`this game speaks protocol ${P.PROTOCOL_VERSION}, you speak ${message.v}`));
        transport.close();
        return;
      }
      if (1 + this.waiting.size >= this.maxPlayers) {
        transport.send(P.full('the game is full'));
        transport.close();
        return;
      }
      const name = String(message.name ?? 'Guest').slice(0, 18) || 'Guest';
      this.waiting.set(transport, { name, hello: message });
      this.#changed();
    };
    transport.onClose = () => this.#drop(transport);
  }

  #drop(transport) {
    if (!this.waiting.delete(transport)) return;
    try { transport.close(); } catch { /* already gone */ }
    this.#changed();
  }

  /** Everyone waiting hears who is here, and so does the host's own screen. */
  #changed() {
    const waiting = [...this.waiting.keys()];
    const players = this.roster().map((r) => ({ name: r.name, host: r.local }));
    waiting.forEach((transport, i) => {
      // Their own line is marked, because two people can pick the same name.
      transport.send(P.room(players.map((p, at) => (at === i + 1 ? { ...p, you: true } : p))));
    });
    this.onRosterChange(this.roster());
  }

  roster() {
    if (this.match) return this.match.roster();
    return [
      { id: 'player', name: this.hostName, local: true },
      ...[...this.waiting.values()].map((w, i) => ({ id: `waiting${i + 1}`, name: w.name, local: false })),
    ];
  }

  /** The match exists now: everyone waiting goes into it, in the order they came. */
  start(peerHost) {
    this.match = peerHost;
    peerHost.onRosterChange = (roster) => this.onRosterChange(roster);
    const waiting = [...this.waiting];
    this.waiting.clear();
    for (const [transport, { hello }] of waiting) {
      peerHost.accept(transport);
      transport.onMessage(hello);
    }
  }

  close() {
    for (const transport of this.waiting.keys()) {
      try { transport.send(P.bye()); transport.close(); } catch { /* going anyway */ }
    }
    this.waiting.clear();
  }
}
