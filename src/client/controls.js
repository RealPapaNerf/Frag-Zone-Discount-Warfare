/**
 * How you have your controls set up: keys, look speed, auto-fire, volume, and
 * where every on-screen button sits. Pure data and arithmetic; the DOM lives in
 * TouchControls.js and hud/ControlsMenu.js.
 *
 * Button places are stored against an edge, in hundredths of the screen's
 * height, rather than as a fraction of the width. A thumb reaches the same
 * distance in from the corner on a phone and on a tablet, whatever the shape.
 */
const KEY = 'fragzone.controls';

export const KEY_ACTIONS = {
  forward: 'Forward', back: 'Back', left: 'Left', right: 'Right',
  jump: 'Jump', crouch: 'Crouch', reload: 'Reload', use: 'Use',
  swap: 'Next weapon', melee: 'Quick melee', lethal: 'Quick explosive', scoreboard: 'Scores',
};

const DEFAULT_KEYS = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  crouch: ['ControlLeft', 'KeyC'],
  reload: ['KeyR'],
  use: ['KeyE'],
  swap: ['KeyQ'],
  melee: ['KeyV'],
  lethal: ['KeyG'],
  scoreboard: ['Tab'],
};

/*
 * The lower right is empty on purpose: it is where the looking thumb lives, and
 * the buttons go round it. Placed from a player's own marked-up screenshots.
 */
/** x: in from `edge` (or right of centre). y: up from the bottom. d: across. */
export const BUTTONS = {
  stick: { name: 'Move', edge: 'l', x: 28, y: 28, d: 34, keep: true },
  // Both fire buttons are off unless you ask: auto-fire does the shooting.
  // With auto-fire off the left one comes back by itself, see isHidden.
  fire: { name: 'Fire (right hand)', edge: 'r', x: 31, y: 35, d: 19, off: true },
  fireLeft: { name: 'Fire (left hand)', edge: 'l', x: 17, y: 62, d: 15, off: true },
  aim: { name: 'Aim', edge: 'r', x: 58, y: 45, d: 21 },
  jump: { name: 'Jump', edge: 'r', x: 43.5, y: 56.5, d: 14 },
  crouch: { name: 'Crouch', edge: 'r', x: 17, y: 54.5, d: 13 },
  reload: { name: 'Reload', edge: 'r', x: 71, y: 21.5, d: 12 },
  swap: { name: 'Next weapon', edge: 'r', x: 10, y: 10, d: 11 },
  melee: { name: 'Quick melee', edge: 'r', x: 17, y: 68, d: 13 },
  lethal: { name: 'Quick explosive', edge: 'r', x: 30, y: 54, d: 12 },
  use: { name: 'Use', edge: 'r', x: 72, y: 35.5, d: 12 },
  weapons: { name: 'Weapon cards', edge: 'c', x: 0, y: 7, d: 11 },
  scores: { name: 'Scores', edge: 'l', x: 8, y: 92, d: 10 },
  pause: { name: 'Pause', edge: 'r', x: 8, y: 92, d: 10, keep: true },
};

/** Where earlier versions put things. Saved exactly like that, nobody chose it. */
const SINCE_FIRST = { fireLeft: [17, 62], jump: [11, 28], crouch: [26, 12], reload: [46, 21], use: [49, 35] };
const OLD_PLACES = {
  1: { ...SINCE_FIRST, fire: [31, 35], aim: [12, 48], melee: [31, 56], lethal: [48, 50] },
  2: { ...SINCE_FIRST, aim: [55, 48], melee: [12, 48], lethal: [31, 54] },
};
const LAYOUT_VERSION = 3;

function untouched(id, saved, version) {
  const was = OLD_PLACES[version ?? 1]?.[id];
  return !!was && saved.edge === BUTTONS[id].edge && saved.x === was[0] && saved.y === was[1]
    && saved.scale === 1 && saved.alpha === 0.8 && !saved.hidden;
}

export const AUTO_FIRE = { always: 'Hip and scope', aim: 'Only when aiming', off: 'Off' };

const RANGES = {
  mouse: [0.2, 4, 1], touch: [0.2, 4, 1], aimLook: [0.2, 1.5, 0.6], volume: [0, 1, 0.8],
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const number = (v, [lo, hi, fallback]) => (Number.isFinite(v) ? clamp(v, lo, hi) : fallback);

export function defaultLayout() {
  return Object.fromEntries(Object.entries(BUTTONS).map(([id, b]) =>
    [id, { edge: b.edge, x: b.x, y: b.y, scale: 1, alpha: 0.8, hidden: !!b.off }]));
}

/** Whatever was saved, made safe: unknown things dropped, missing ones filled. */
export function cleanControls(raw) {
  const from = raw && typeof raw === 'object' ? raw : {};
  const layout = defaultLayout();
  for (const [id, base] of Object.entries(layout)) {
    const saved = from.layout?.[id];
    if (!saved || typeof saved !== 'object') continue;
    if (untouched(id, saved, from.layoutVersion)) continue;
    layout[id] = {
      edge: ['l', 'r', 'c'].includes(saved.edge) ? saved.edge : base.edge,
      x: number(saved.x, [-200, 400, base.x]),
      y: number(saved.y, [0, 400, base.y]),
      scale: number(saved.scale, [0.5, 2, 1]),
      alpha: number(saved.alpha, [0.1, 1, 0.8]),
      hidden: !!saved.hidden && !BUTTONS[id].keep,
    };
  }
  const keys = {};
  for (const [action, fallback] of Object.entries(DEFAULT_KEYS)) {
    const saved = from.keys?.[action];
    keys[action] = Array.isArray(saved) && saved.every((k) => typeof k === 'string')
      ? saved.slice(0, 2) : [...fallback];
  }
  return {
    mouse: number(from.mouse, RANGES.mouse),
    touch: number(from.touch, RANGES.touch),
    aimLook: number(from.aimLook, RANGES.aimLook),
    volume: number(from.volume, RANGES.volume),
    autoFire: Object.hasOwn(AUTO_FIRE, from.autoFire) ? from.autoFire : 'always',
    aimHold: !!from.aimHold,
    crouchHold: !!from.crouchHold,
    keys,
    layout,
    layoutVersion: LAYOUT_VERSION,
  };
}

export function loadControls() {
  try { return cleanControls(JSON.parse(localStorage.getItem(KEY) ?? '{}')); } catch { return cleanControls({}); }
}

export function saveControls(controls) {
  try { localStorage.setItem(KEY, JSON.stringify(controls)); } catch { /* private mode: lasts the session */ }
}

/** One key does one thing, so taking it for one action removes it from the rest. */
export function bindKey(keys, action, code) {
  const out = {};
  for (const [a, codes] of Object.entries(keys)) out[a] = codes.filter((c) => c !== code);
  out[action] = [code];
  return out;
}

/** Whether a button is out of play. There is always some way to shoot. */
export function isHidden(id, { layout, autoFire }) {
  if (id === 'fireLeft' && autoFire === 'off' && layout.fire.hidden) return false;
  return layout[id].hidden;
}

/**
 * One layout unit in pixels. On a squarer screen, like a tablet, it goes by the
 * width, or the two sides would meet in the middle and cover the crosshair.
 */
export const layoutUnit = (width, height) => Math.min(height, width / 1.95) / 100;

/** Where a button's centre lands, in pixels, always wholly on the screen. */
export function placeButton(id, spot, width, height) {
  const unit = layoutUnit(width, height);
  const size = BUTTONS[id].d * unit * spot.scale;
  const x = spot.edge === 'l' ? spot.x * unit : spot.edge === 'r' ? width - spot.x * unit : width / 2 + spot.x * unit;
  const half = size / 2;
  return {
    size,
    x: clamp(x, half, Math.max(half, width - half)),
    y: clamp(height - spot.y * unit, half, Math.max(half, height - half)),
  };
}

/** The reverse: a pixel somebody dragged a button to, tied to the nearest edge. */
export function spotAt(spot, px, py, width, height) {
  const unit = layoutUnit(width, height);
  const edge = Math.abs(px - width / 2) < width * 0.1 ? 'c' : px < width / 2 ? 'l' : 'r';
  const x = edge === 'l' ? px : edge === 'r' ? width - px : px - width / 2;
  return { ...spot, edge, x: x / unit, y: (height - py) / unit };
}
