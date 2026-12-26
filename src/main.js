import { loadContent, browserReader, acceptMap } from './data/Content.js';
import { libraryUrl, fetchArenas } from './data/MapLibrary.js';
import { Game } from './client/Game.js';
import { Menu } from './client/hud/Menu.js';
import { JoinScreen } from './client/hud/JoinScreen.js';
import { ControlsMenu } from './client/hud/ControlsMenu.js';
import { saveControls } from './client/controls.js';
import { Splash } from './client/hud/Splash.js';
import { BootProgress } from './client/BootProgress.js';
import { PeerHost } from './client/PeerHost.js';
import { RemoteHost } from './client/RemoteHost.js';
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

    // Arrived through a host's invite link: straight in, see joinByLink.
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

  let connecting = false;
  menu.onStart = async (settings) => {
    if (connecting) return; // a second press would open the room twice
    connecting = true;
    menu.setBusy(settings.net !== 'solo');
    try {
      await startMatch(settings);
    } finally {
      connecting = false;
      menu.setBusy(false);
    }
  };

  const startMatch = async (settings) => {
    let host = null;

    // Hosting and joining both have to make the connection before there is a
    // match to start, and both can fail in ways the player needs told about
    // while still sitting in the lobby — so they happen here, not behind the
    // loading screen.
    if (settings.net !== 'solo') {
      const room = normaliseRoom(settings.room);
      if (!room) {
        menu.setNetStatus('Type a room name first — both of you need to type the same one.', 'bad');
        return;
      }

      menu.setNetStatus('Getting ready to connect…');
      let rooms;
      try {
        rooms = await loadRooms();
      } catch {
        // Already reloaded once and still nothing: it is the connection.
        if (new URLSearchParams(location.search).has('v')) {
          menu.setNetStatus('Could not download the multiplayer part of the game. Check your connection and press it again.', 'bad');
        } else {
          menu.setNetStatus('The game was updated since you opened this page. Loading the new one…');
          reloadUpdated(settings.net, room);
        }
        return;
      }
      const { hostRoom, joinHostedRoom } = rooms;

      try {
        if (settings.net === 'host') {
          menu.setNetStatus(`Opening "${room}"…`);
          host = new PeerHost({ content, ...settings });
          session = hostRoom(room, host, {
            onRoster: (roster) => menu.setNetStatus(
              roster.length > 1
                ? `In "${room}": ${roster.map((r) => r.name).join(', ')}`
                : `Hosting "${room}" — waiting for someone to join.`,
              'good',
            ),
          });
          menu.setNetStatus(`Hosting "${room}" — tell them to Join with that name.`, 'good');
        } else {
          menu.setNetStatus(`Looking for "${room}"…`);
          session = await joinHostedRoom(room);
          const remote = new RemoteHost({
            content,
            transport: session.transport,
            playerName: settings.playerName,
            face: settings.face,
            skinId: settings.skinId,
          });
          await remote.join();
          host = remote;
          remote.onClosed = () => {
            if (game.host !== remote) return;
            game.stop();
            leaveRoom();
            joinByLink(room, 'The host left the match. Looking for them again…');
          };
          menu.setNetStatus(`Joined "${room}".`, 'good');
        }
      } catch (error) {
        leaveRoom();
        menu.setNetStatus(error.message, 'bad');
        return;
      }
    }

    await enterMatch(settings, host);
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
   * From an invite link into the match, with nothing to press. The host is very
   * often not there yet, because they are still in the app they sent it from, so
   * this keeps looking until they are or you say stop.
   */
  const joinScreen = new JoinScreen(joinRoot);
  const joinByLink = async (room, firstLine = 'Finding the match…') => {
    if (connecting) return;
    connecting = true;
    const cancel = new AbortController();
    joinScreen.onCancel = () => {
      cancel.abort();
      joinScreen.hide();
      menu.show('lobby');
    };
    menu.hide();
    joinScreen.show(room);
    joinScreen.setStatus(firstLine);
    let remote = null;
    try {
      const { joinHostedRoom } = await loadRooms();
      for (let tries = 1; !remote && !cancel.signal.aborted; tries++) {
        try {
          session = await joinHostedRoom(room, { timeoutMs: 20000, signal: cancel.signal });
          joinScreen.setStatus('Found them. Getting you in…');
          const settings = menu.settings();
          const next = new RemoteHost({
            content,
            transport: session.transport,
            playerName: menu.state.name.trim() ? settings.playerName : 'Guest',
            face: settings.face,
            skinId: settings.skinId,
          });
          await next.join(8000);
          remote = next;
        } catch (error) {
          await session?.close();
          session = null;
          if (cancel.signal.aborted) return;
          if (/full|protocol|does not have/.test(error.message)) {
            joinScreen.setStatus(`Could not join: ${error.message}.`, true);
            return;
          }
          joinScreen.setStatus(tries < 3
            ? 'Your friend is not in the game yet. You will go in as soon as they are.'
            : 'Still looking. Ask them to press Host and keep the game open on their screen. If they already are, try both being on the same Wi-Fi.');
        }
      }
      if (cancel.signal.aborted) { leaveRoom(); return; }
    } catch {
      // The networking file is gone: this page is older than the last deploy.
      if (new URLSearchParams(location.search).has('v')) {
        joinScreen.setStatus('Could not download the multiplayer part of the game. Check your connection and reload.', true);
      } else reloadUpdated('join', room);
      return;
    } finally {
      connecting = false;
    }
    // If the host goes away, so does the match: look for them again.
    remote.onClosed = () => {
      if (game.host !== remote) return;
      game.stop();
      leaveRoom();
      joinByLink(room, 'The host left the match. Looking for them again…');
    };
    joinScreen.hide();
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
    joinByLink(invited);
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
