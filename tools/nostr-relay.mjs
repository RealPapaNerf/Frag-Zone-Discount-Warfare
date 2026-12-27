/**
 * The least Nostr relay that will introduce two browsers: it remembers each
 * socket's subscriptions and passes every event to the sockets asking for it.
 * Nothing is stored, which is all Trystero's short-lived events want.
 *
 * It lets the multiplayer smoke run with no internet, and tells you whether a
 * failure is the game's or the public relays'. To point a browser at one:
 *
 *   node tools/nostr-relay.mjs 4190
 *   localStorage.setItem('fragzone.relays', '["ws://localhost:4190"]')
 */
import { WebSocketServer } from 'ws';
import { pathToFileURL } from 'node:url';

export function startRelay(port) {
  const server = new WebSocketServer({ port });
  const wants = (filter, event) =>
    (!filter.kinds || filter.kinds.includes(event.kind))
    && Object.entries(filter).every(([key, values]) => !key.startsWith('#')
      || event.tags?.some((tag) => tag[0] === key.slice(1) && values.includes(tag[1])));

  server.on('connection', (socket) => {
    socket.subs = new Map();
    socket.on('message', (raw) => {
      let message;
      try { message = JSON.parse(raw); } catch { return; }
      const [type, a, ...rest] = message;
      if (type === 'REQ') {
        socket.subs.set(a, rest);
        socket.send(JSON.stringify(['EOSE', a]));
      } else if (type === 'CLOSE') {
        socket.subs.delete(a);
      } else if (type === 'EVENT') {
        socket.send(JSON.stringify(['OK', a.id, true, '']));
        for (const other of server.clients) {
          for (const [subId, filters] of other.subs ?? []) {
            if (filters.some((f) => wants(f, a))) other.send(JSON.stringify(['EVENT', subId, a]));
          }
        }
      }
    });
  });
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.argv[2] ?? 4190);
  startRelay(port);
  console.log(`nostr relay on ws://localhost:${port}`);
}
