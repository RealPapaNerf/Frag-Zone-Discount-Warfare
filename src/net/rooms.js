import { joinRoom, getRelaySockets } from 'trystero/nostr';
import { Transport } from './Transport.js';
export { normaliseRoom } from './roomName.js';

/**
 * Finding each other, without a server of ours.
 *
 * The game is static files on GitHub Pages, so there is nothing of ours
 * running anywhere to introduce two browsers. Trystero borrows someone
 * else's: peers announce themselves on public Nostr relays under a room
 * name, swap connection details there, and then talk directly. Only that
 * introduction touches the relay — every snapshot and command afterwards is
 * peer to peer, and Trystero encrypts the introduction itself.
 *
 * So joining is a room name, typed by both people. No codes, no pasting.
 *
 * On NAT: most home connections pair up directly using STUN, which Trystero
 * supplies. A minority — symmetric NAT, some mobile and workplace networks —
 * cannot, and need a TURN relay to forward the traffic. There is no free TURN
 * worth hardcoding (Open Relay now wants an API key), so it is a setting:
 * paste credentials in and they are used, leave it empty and you get STUN
 * only, which is the right default because it costs nothing and usually
 * works. If someone cannot connect while everyone else can, that is this.
 */

const APP_ID = 'frag-zone-discount-warfare';
const TURN_KEY = 'fragzone.turn';
const CHANNEL = 'fz';
const CLAIM = 'fzhost';
const RELAYS_KEY = 'fragzone.relays';

/**
 * TURN servers to add to the STUN ones Trystero already uses. Added, not
 * swapped in: a relay alone would send every match the long way round.
 * @returns {Array<{urls: string|string[], username?: string, credential?: string}>|undefined}
 */
export function turnConfig() {
  try {
    const raw = localStorage.getItem(TURN_KEY);
    if (!raw) return undefined;
    const t = JSON.parse(raw);
    if (!t?.urls) return undefined;
    return [{ urls: t.urls, username: t.username, credential: t.credential }];
  } catch {
    return undefined;
  }
}

/**
 * The relays that introduce players. Named here rather than left to Trystero,
 * whose own list is picked five at a time by app id and had gone bad for ours:
 * four of the five no longer answered and the fifth would not carry a join, so
 * nobody could find anybody. Each of these carried a whole join, two browsers
 * into one room, on its own (MP_RELAYS=wss://… npm run smoke:mp). All are used
 * at once, so the game survives losing most of them, and when they do rot the
 * room screen says so and `MP_RELAYS=public npm run smoke:mp` shows it.
 */
const RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://nostr.mom',
  'wss://relay.snort.social',
  'wss://offchain.pub',
];

/** Your own relays in place of those: a JSON list of wss:// urls in localStorage. */
function relayUrls() {
  try {
    const list = JSON.parse(localStorage.getItem(RELAYS_KEY) ?? 'null');
    return Array.isArray(list) && list.length ? list.map(String) : RELAYS;
  } catch {
    return RELAYS;
  }
}

/**
 * How many of the introduction relays we are actually talking to. None means
 * nobody can find anybody, whatever else is right.
 * @returns {{open: number, total: number}}
 */
export function relayHealth() {
  try {
    const sockets = Object.values(getRelaySockets());
    return { open: sockets.filter((s) => s?.readyState === 1).length, total: sockets.length };
  } catch {
    return { open: 0, total: 0 };
  }
}

export function setTurn(config) {
  try {
    if (config?.urls) localStorage.setItem(TURN_KEY, JSON.stringify(config));
    else localStorage.removeItem(TURN_KEY);
  } catch { /* private mode: run without it */ }
}

/** One peer's end of a Trystero room, behind the Transport interface. */
class TrysteroTransport extends Transport {
  constructor(action, peerId) {
    super();
    this.action = action;
    this.peerId = peerId;
    this.isOpen = true;
  }

  get open() { return this.isOpen; }

  send(message) {
    if (!this.isOpen) return;
    try { this.action.send(message, { target: this.peerId }); }
    catch { /* the channel went while we were writing to it */ }
  }

  deliver(message) { this.onMessage(message); }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.onClose();
  }
}

/**
 * @param {string} roomName
 * @param {(peerId: string) => void} onTrouble  the two browsers found each other
 *   and swapped details, and then could not open a connection: their networks
 *   will not pair directly. Worth its own callback, because from the outside it
 *   looks exactly like the other person not being there.
 */
function connect(roomName, onTrouble = () => {}) {
  const turn = turnConfig();
  const urls = relayUrls();
  const room = joinRoom(
    {
      appId: APP_ID,
      ...(turn ? { turnConfig: turn } : {}),
      relayConfig: { urls, redundancy: urls.length },
    },
    `fz-${roomName}`,
    {
      onJoinError: (details) => {
        console.warn(`[frag-zone] ${details?.error}`);
        if (/could not connect/.test(details?.error ?? '')) onTrouble(details.peerId);
      },
    },
  );
  return { room, channel: room.makeAction(CHANNEL), claim: room.makeAction(CLAIM) };
}

/**
 * Open a room and hand every arrival to `door.accept` as a Transport. The door
 * is the lobby while people gather, and it passes them on to the match after.
 *
 * The host announces itself to each peer as it appears, and again to anyone
 * who asks, which is how a joiner knows which of the people in the room is
 * running things.
 */
export function hostRoom(roomName, door, { onTrouble = () => {} } = {}) {
  const { room, channel, claim } = connect(roomName, onTrouble);
  const transports = new Map();
  const say = (peerId) => { claim.send({ host: true }, { target: peerId }).catch(() => {}); };

  channel.onMessage = (data, { peerId }) => transports.get(peerId)?.deliver(data);

  room.onPeerJoin = (peerId) => {
    transports.get(peerId)?.close(); // the same person, back after a drop
    const transport = new TrysteroTransport(channel, peerId);
    transports.set(peerId, transport);
    door.accept(transport);
    say(peerId);
  };

  room.onPeerLeave = (peerId) => {
    transports.get(peerId)?.close();
    transports.delete(peerId);
  };

  claim.onMessage = (data, { peerId }) => {
    if (data?.ask && transports.has(peerId)) say(peerId);
    // Someone else in the same room also pressed Host. Both will serve their
    // own matches to whoever reached them first, which is confusing but not
    // broken — worth saying out loud rather than silently halving the game.
    if (data?.host) console.warn(`[frag-zone] another host (${peerId}) is in room "${roomName}"`);
  };

  return {
    room,
    close() {
      for (const t of transports.values()) t.close();
      transports.clear();
      try { room.leave(); } catch { /* already gone */ }
    },
  };
}

/**
 * Join a room and wait for whoever is hosting to introduce themselves, for as
 * long as it takes: the host is very often not there yet. Stays in the room
 * throughout, because leaving and coming back throws away a handshake that may
 * have been seconds from finishing. Rejects only when `signal` aborts.
 * @returns {Promise<{transport: Transport, room: object, close: Function}>}
 */
export function joinHostedRoom(roomName, { signal = null, onTrouble = () => {} } = {}) {
  const { room, channel, claim } = connect(roomName, onTrouble);
  let transport = null;

  channel.onMessage = (data, { peerId }) => {
    if (transport && transport.peerId === peerId) transport.deliver(data);
  };

  return new Promise((resolve, reject) => {
    // Leaving takes a moment, and joining again before it is done gets you the
    // room you are on your way out of.
    const giveUp = async (error) => {
      claim.onMessage = () => {};
      try { await room.leave(); } catch { /* nothing to leave */ }
      reject(error);
    };
    if (signal?.aborted) { giveUp(new Error('cancelled')); return; }
    signal?.addEventListener('abort', () => { if (!transport) giveUp(new Error('cancelled')); }, { once: true });

    // The host says so unprompted, but ask as well: one lost message should
    // not be the difference between playing and a spinner.
    room.onPeerJoin = (peerId) => { claim.send({ ask: true }, { target: peerId }).catch(() => {}); };

    claim.onMessage = (data, { peerId }) => {
      if (!data?.host || transport) return;
      transport = new TrysteroTransport(channel, peerId);
      room.onPeerLeave = (gone) => { if (gone === peerId) transport.close(); };
      resolve({
        transport,
        room,
        async close() {
          transport.close();
          try { await room.leave(); } catch { /* already gone */ }
        },
      });
    };
  });
}
