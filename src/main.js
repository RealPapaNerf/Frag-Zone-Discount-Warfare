import { loadContent, browserReader, acceptMap } from './data/Content.js';
import { libraryUrl, fetchArenas } from './data/MapLibrary.js';
import { Game } from './client/Game.js';
import { Menu, copyText } from './client/hud/Menu.js';
import { RoomScreen } from './client/hud/RoomScreen.js';
import { ControlsMenu } from './client/hud/ControlsMenu.js';
import { saveControls } from './client/controls.js';
import { Splash } from './client/hud/Splash.js';
import { BootProgress } from './client/BootProgress.js';
import { PeerHost } from './client/PeerHost.js';
import { RemoteHost } from './client/RemoteHost.js';
import { HostLobby } from './client/HostLobby.js';
import { normaliseRoom } from './net/roomName.js';

const canvas = document.getElementById('game');
const hudRoot = document.getElementById('hud');
const touchRoot = document.getElementById('touch');
const controlsRoot = document.getElementById('controls');
const menuRoot = document.getElementById('menu');
const joinRoot = document.getElementById('join');
const splashRoot = document.getElementById('splash');
const loadingRoot = document.getElementById('loading');

/**
 * Collect a map the editor left in sessionStorage. Taken rather than read:
 * a reload should not silently keep playtesting a map you have since changed.
 */
function takePlaytestMap() {
  if (!new URLSearchParams(location.search).has('playtest')) return null;
  try {
    const raw = sessionStorage.getItem('fragzone.playtest.map');
    sessionStorage.removeItem('fragzone.playtest.map');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Weapons the workshop left for us, taken the same way as a playtest map. */
function takePlaytestWeapons() {
  if (!new URLSearchParams(location.search).has('playtest')) return [];
  try {
    const raw = sessionStorage.getItem('fragzone.playtest.weapons');
    sessionStorage.removeItem('fragzone.playtest.weapons');
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/**
 * A library is someone else's static server, so it gets a short leash: past
 * this, boot carries on without it. Long enough for a cold Pages edge, short
 * enough that a dead library is not mistaken for a dead game.
 */
const LIBRARY_TIMEOUT_MS = 8000;

/**
 * Fold the map library's arenas into content as if the manifest had listed
 * them. Never throws — the worst case is the bundled maps and a note.
 *
 * A library arena whose id matches one that ships with the game is skipped
 * rather than preferred: someone else's server should not be able to change
 * a map you already have by naming a document after it.
 */
async function addLibraryArenas(content, detail) {
  const url = libraryUrl();
  if (!url) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIBRARY_TIMEOUT_MS);
  try {
    detail?.(url);
    const lib = await fetchArenas(url, { signal: controller.signal });
    const added = [];
    const rejected = [...lib.failures];
    for (const doc of lib.arenas) {
      if (content.maps[doc.id]) {
        rejected.push({ id: doc.id, error: 'an arena of that name already ships with the game' });
        continue;
      }
      try {
        acceptMap(content, doc);
        added.push(doc);
      } catch (error) {
        rejected.push({ id: doc.id, error: error.message });
      }
    }
    return { url, name: lib.name, added, rejected, skipped: lib.skipped };
  } catch (error) {
    // An abort reads as a plain DOMException; say what actually happened.
    const why = controller.signal.aborted ? `no answer in ${LIBRARY_TIMEOUT_MS / 1000} s` : error.message;
    return { url, error: why, added: [], rejected: [] };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Hosting and joining live in their own file, because trystero is big and most
 * matches are solo. Every deploy deletes the old copy of it, so a page opened
 * before a deploy would ask for something that is gone. Fetched as soon as the
 * lobby is up, then, and kept.
 */
let roomsModule = null;
function loadRooms() {
  roomsModule ??= import('./net/rooms.js').catch((error) => { roomsModule = null; throw error; });
  return roomsModule;
}

/** Start again on the current version, back in the lobby with the room set. */
function reloadUpdated(net, room) {
  const url = new URL(location.href);
  url.searchParams.delete('join');
  url.searchParams.delete('host');
  url.searchParams.set(net, room);
  url.searchParams.set('v', Date.now().toString(36)); // past any cached page
  location.replace(url);
}

async function boot() {
  // We are alive, so the "code never started" watchdog in index.html is moot.
  clearTimeout(window.__bootWatchdog);

  const progress = new BootProgress(loadingRoot);
  progress.setBuild(__BUILD_SHA__, __BUILD_TIME__);

  // Everything before this line — downloading the bundle, parsing three.js,
  // running the module graph — happened before any code of ours could report
  // on it, so account for it from the navigation start.
  progress.note('Downloading and parsing scripts', performance.now());

  let game;
  let menu;
  // Declared out here because hosting and joining, below, need it long after
  // this try block has ended.
  let content;
  // Also decides whether the title screen is worth showing — someone who
  // followed a friend's invite link wants to be in the lobby, not watching
  // a logo bounce.
  let invited = null;
  let reopened = false; // back from reloading, about to host
  try {
    content = await progress.run('Loading content', (detail) =>
      loadContent(
        browserReader(import.meta.env.BASE_URL),
        (done, total, path) => detail(`${done}/${total} · ${path}`),
      ));

    // Arenas from the public map library, folded in before the lobby is built
    // so they are indistinguishable from the ones in the manifest.
    const library = await progress.run('Checking the map library', (detail) =>
      addLibraryArenas(content, detail));
    if (library?.error) console.warn(`[frag-zone] map library: ${library.error}`);
    for (const r of library?.rejected ?? []) console.warn(`[frag-zone] map library skipped "${r.id}": ${r.error}`);
    if (library?.added.length) {
      console.info(`[frag-zone] map library added ${library.added.map((m) => m.id).join(', ')}`);
    }

    // A map handed over by the editor's Playtest button. It is injected into
    // the loaded content as if it had always been there, so everything
    // downstream — the lobby's arena list, the loader, the host — treats it
    // like any other map and the editor needs no special path in the game.
    let playtest = takePlaytestMap();
    if (playtest) {
      try {
        acceptMap(content, playtest);
        content.manifest.defaults.map = playtest.id;
        console.info(`[frag-zone] playtesting "${playtest.name}" from the editor`);
      } catch (error) {
        // Better to boot into the lobby and say why than to hand the
        // renderer a map the loader would have rejected.
        console.error(`[frag-zone] the editor's map was rejected: ${error.message}`);
        playtest = null;
      }
    }

    // Weapons from the workshop arrive the same way, and go straight into the
    // default loadout — you pressed "Try it" to try it, not to pick it again.
    const tryWeapons = takePlaytestWeapons();
    if (tryWeapons.length) {
      for (const w of tryWeapons) content.weapons[w.id] = w;
      content.manifest.defaults.loadout = [
        ...tryWeapons.map((w) => w.id),
        ...content.manifest.defaults.loadout,
      ].slice(0, 3);
      console.info(`[frag-zone] trying ${tryWeapons.map((w) => w.name).join(', ')}`);
    }

    game = await progress.run('Creating WebGL renderer', () =>
      new Game({ canvas, hudRoot, touchRoot, content }));

    menu = await progress.run('Building lobby', () =>
      new Menu(menuRoot, content));

    const notes = [];
    if (playtest) notes.push(`arena <b>${playtest.name}</b>`);
    if (tryWeapons.length) notes.push(`weapon${tryWeapons.length > 1 ? 's' : ''} <b>${tryWeapons.map((w) => w.name).join(', ')}</b>`);
    if (notes.length) menu.setNote?.(`Trying ${notes.join(' and ')} — changes are not saved from here.`);
    // Only worth saying when something is missing because of it. A library
    // that worked needs no announcement: its arenas are just in the list.
    else if (library?.error) menu.setNote?.(`The map library did not answer (${library.error}) — the arenas that ship with the game are all here.`);

    // Arrived through a host's invite link: straight to the room, see joinRoomAsGuest.
    invited = normaliseRoom(new URLSearchParams(location.search).get('join'));
    if (invited) menu.presetJoin(invited); // for if they cancel
    // Or reloaded on the way to hosting, because this page was out of date.
    const hosting = normaliseRoom(new URLSearchParams(location.search).get('host'));
    if (hosting) { menu.presetHost(hosting); invited = null; reopened = true; }
  } catch (error) {
    progress.fail(error);
    throw error;
  }

  // Whatever room we are in, so quitting can leave it.
  let session = null;
  const leaveRoom = () => { session?.close(); session = null; };

  const roomScreen = new RoomScreen(joinRoot);
  roomScreen.onShare = () => menu.shareInvite();
  roomScreen.onCopy = () => copyText(menu.inviteUrl());

  let connecting = false;
  menu.onStart = async (settings) => {
    if (connecting) return; // a second press would open the room twice
    if (settings.net === 'solo') { await enterMatch(settings, null); return; }

    const room = normaliseRoom(settings.room);
    if (!room) {
      menu.setNetStatus('Type a room name first — both of you need to type the same one.', 'bad');
      return;
    }
    if (settings.net === 'join') { joinRoomAsGuest(room); return; }

    connecting = true;
    menu.setBusy(true);
    menu.setNetStatus('Getting ready to connect…');
    try {
      const rooms = await loadRooms();
      menu.setNetStatus('');
      openRoom(settings, room, rooms);
    } catch {
      // Already reloaded once and still nothing: it is the connection.
      if (new URLSearchParams(location.search).has('v')) {
        menu.setNetStatus('Could not download the multiplayer part of the game. Check your connection and press it again.', 'bad');
      } else {
        menu.setNetStatus('The game was updated since you opened this page. Loading the new one…');
        reloadUpdated('host', room);
      }
    } finally {
      connecting = false;
      menu.setBusy(false);
    }
  };

  const enterMatch = async (settings, host) => {
    menu.hide();
    // Match start gets the same treatment: it is where the nav graph is built.
    const matchProgress = new BootProgress(loadingRoot);
    try {
      await game.start(settings, matchProgress, host);
    } catch (error) {
      leaveRoom();
      matchProgress.fail(error);
      throw error;
    }
    console.info(`[frag-zone] match start\n${matchProgress.summary()}`);
    matchProgress.finish();
  };

  /**
   * What the room screen says while nothing has happened yet. Called once a
   * second, because the honest answer changes: no relay reached means nobody can
   * find anybody, and that must not look like a friend who is merely late.
   * @returns {(() => void) & {now: () => void}} stop, and `.now()` to say it again at once
   */
  const watchRoom = (rooms, describe) => {
    const began = performance.now();
    const tick = () => describe((performance.now() - began) / 1000, rooms.relayHealth());
    const timer = setInterval(tick, 1000);
    tick();
    return Object.assign(() => clearInterval(timer), { now: tick });
  };
  const UNREACHABLE = 'This device cannot reach the servers that introduce players to each other. '
    + 'Check the connection; a VPN, ad blocker or school or work network can block them.';
  const WONT_PAIR = 'your two networks will not connect to each other directly. '
    + 'Get both devices on the same Wi-Fi, or have one switch between Wi-Fi and mobile data.';

  /**
   * Hosting: open the room and wait in it. Friends arrive as they open the link,
   * and the match starts when the host says so. Anyone later goes straight in.
   */
  const openRoom = (chosen, room, rooms) => {
    // "Waiting for You to start" reads badly on somebody else's screen.
    const settings = { ...chosen, playerName: menu.state.name.trim() ? chosen.playerName : 'Host' };
    const lobby = new HostLobby({ hostName: settings.playerName });
    let trouble = false;
    session = rooms.hostRoom(room, lobby, { onTrouble: () => { trouble = true; } });

    menu.hide();
    roomScreen.show({ room, hosting: true, inviteUrl: menu.inviteUrl() });
    const draw = (roster) => roomScreen.setPlayers(roster.map((r) => ({ name: r.name, host: r.local, you: r.local })));
    draw(lobby.roster());
    lobby.onRosterChange = (roster) => { if (!lobby.started) { draw(roster); stopWatching.now(); } };

    const stopWatching = watchRoom(rooms, (seconds, relays) => {
      const guests = lobby.roster().length - 1;
      if (guests) {
        roomScreen.setStatus(`${guests === 1 ? 'Your friend is' : `${guests} friends are`} in. Start when everyone is here.`);
      } else if (!relays.open && seconds > 8) {
        roomScreen.setStatus(`Nobody can find this room yet. ${UNREACHABLE}`, true);
      } else if (trouble) {
        roomScreen.setStatus(`Somebody found the room, but ${WONT_PAIR}`, true);
      } else if (!relays.open) {
        roomScreen.setStatus('Opening the room…');
      } else {
        roomScreen.setStatus('The room is open. Send the link, and keep this page on screen while friends arrive.');
      }
    });

    roomScreen.onCancel = () => {
      stopWatching();
      lobby.close();
      leaveRoom();
      roomScreen.hide();
      menu.show('lobby');
    };
    roomScreen.onStart = async () => {
      stopWatching();
      roomScreen.hide();
      const host = new PeerHost({ content, ...settings });
      lobby.start(host);
      await enterMatch(settings, host);
    };
  };

  /**
   * From an invite link, or the Join button, into the room and then the match,
   * with nothing more to press. The host is very often not there yet, because
   * they are still in the app they sent the link from, so this stays in the room
   * until they are, or you say stop.
   */
  // Leaving a room takes a moment, and joining it again before that is done
  // gets you the room you are on your way out of.
  let leaving = Promise.resolve();
  const joinRoomAsGuest = async (room, firstLine = 'Finding the room…') => {
    if (connecting) return;
    connecting = true;
    const cancel = new AbortController();
    let pending = null; // talking to a host who has not started yet
    roomScreen.onCancel = () => {
      cancel.abort();
      pending?.close();
      roomScreen.hide();
      menu.show('lobby');
    };
    menu.hide();
    roomScreen.show({ room });
    roomScreen.setStatus(firstLine);
    let remote = null;
    let stopWatching = () => {};
    try {
      const rooms = await loadRooms();
      while (!remote && !cancel.signal.aborted) {
        let trouble = false;
        stopWatching = watchRoom(rooms, (seconds, relays) => {
          if (seconds < 3) return; // leave the first line up long enough to read
          if (!relays.open && seconds > 8) roomScreen.setStatus(UNREACHABLE, true);
          else if (trouble) roomScreen.setStatus(`Found your friend, but ${WONT_PAIR}`, true);
          else if (seconds < 12) roomScreen.setStatus('Looking for the room…');
          else {
            roomScreen.setStatus('Nobody has opened this room yet. You will be let in the moment your friend does. '
              + 'They need the game open on their screen.');
          }
        });
        try {
          await leaving;
          session = await rooms.joinHostedRoom(room, { signal: cancel.signal, onTrouble: () => { trouble = true; } });
          stopWatching();
          roomScreen.setStatus('Found them. Getting you in…');
          const settings = menu.settings();
          const next = new RemoteHost({
            content,
            transport: session.transport,
            playerName: menu.state.name.trim() ? settings.playerName : 'Guest',
            face: settings.face,
            skinId: settings.skinId,
          });
          next.onRoom = (players) => {
            roomScreen.setTitle('YOU ARE IN THE ROOM');
            roomScreen.setPlayers(players);
            const host = players.find((p) => p.host)?.name ?? 'the host';
            roomScreen.setStatus(`Waiting for ${host} to start the fight.`);
          };
          pending = next;
          await next.join(10000);
          remote = next;
        } catch (error) {
          stopWatching();
          pending = null;
          leaving = Promise.resolve(session?.close()).catch(() => {});
          session = null;
          // Not waited for: they may press Join again before we are out.
          if (cancel.signal.aborted) return;
          await leaving;
          if (/full|protocol|does not have/.test(error.message)) {
            const stale = /protocol/.test(error.message)
              ? ' One of you has an old copy of the game open: both reload the page and try again.' : '';
            roomScreen.setStatus(`Could not join: ${error.message}.${stale}`, true);
            return;
          }
          roomScreen.setTitle('JOINING YOUR FRIEND');
          roomScreen.setPlayers([]);
          roomScreen.setStatus('Lost the room. Looking for it again…');
        }
      }
      if (cancel.signal.aborted) { leaveRoom(); return; }
    } catch {
      // The networking file is gone: this page is older than the last deploy.
      if (new URLSearchParams(location.search).has('v')) {
        roomScreen.setStatus('Could not download the multiplayer part of the game. Check your connection and reload.', true);
      } else reloadUpdated('join', room);
      return;
    } finally {
      stopWatching();
      connecting = false;
    }
    // If the host goes away, so does the match: look for them again.
    remote.onClosed = () => {
      if (game.host !== remote) return;
      game.stop();
      leaveRoom();
      joinRoomAsGuest(room, 'The host left the match. Looking for them again…');
    };
    roomScreen.hide();
    await enterMatch(menu.settings(), remote);
    if (remote.closed) remote.onClosed(); // while it was loading
  };

  game.touch.onInvite = () => menu.shareInvite();
  const controlsMenu = new ControlsMenu(controlsRoot, game.input.controls);
  controlsMenu.onChange = (controls) => { game.setControls(controls); saveControls(controls); };
  controlsMenu.onEditLayout = () => game.touch.edit();
  menu.onControls = () => controlsMenu.show();
  menu.onResume = () => { menu.hide(); game.resume(); };
  menu.onQuit = () => { const left = game.host; game.stop(); left?.close?.(); leaveRoom(); menu.setNetStatus(''); menu.show('lobby'); };
  game.onPauseChange = (paused) => { if (paused) menu.show('paused'); };

  window.addEventListener('keydown', (event) => {
    // R reloads during a match and only restarts once one is over, because
    // reload is the binding every other shooter has trained into your hands.
    if (event.code !== 'KeyR' || !game.running || game.paused) return;
    if (game.snapshot?.match?.state === 'over') game.restart();
  });

  loadRooms().catch(() => { /* said properly if they press Host or Join */ });

  // Readable in the console, and on window.__boot, if start-up felt slow.
  console.info(`[frag-zone] build ${__BUILD_SHA__} (${__BUILD_TIME__})`);
  console.info(`[frag-zone] boot\n${progress.summary()}`);
  progress.finish();

  if (invited) {
    joinRoomAsGuest(invited);
  } else if (reopened) {
    menu.show('lobby');
  } else {
    const splash = new Splash(splashRoot);
    splash.onDone = () => menu.show('lobby');
    splash.show();
  }

  // Handy while building: window.game.host.world is the live simulation.
  window.game = game;
}

boot();
