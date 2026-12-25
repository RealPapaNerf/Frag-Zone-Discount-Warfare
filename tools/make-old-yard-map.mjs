/**
 * Builds "The Old Yard": a brick house with an inside, a basement, a big back
 * yard with trenches in it, and tunnels joining the basement, the well house
 * and the two sheds.
 *
 *   node tools/make-old-yard-map.mjs [outfile]
 *
 * x runs along the house, -z is the back yard, metres. The yard is laid out
 * 1.3 times life size because fighters run at 10 m/s and a real hallway is
 * over before you have seen it.
 */
import { writeFileSync } from 'node:fs';
import { Arena } from '../src/engine/sim/Arena.js';
import { generateWaypoints } from '../src/editor/waypoints.js';

const out = process.argv[2] ?? new URL('../public/data/maps/old_yard.json', import.meta.url).pathname;
const r2 = (v) => Math.round(v * 100) / 100;

const brushes = [], decor = [], ladders = [], jumpPads = [], swings = [], spawns = [], nodes = [], links = [];
const EDGE = { x0: -44, x1: 44, z0: -60, z1: 36 };
const FLOOR = 0.5;      // the house floor, one step up from the grass
const CEIL = 3.5;
const DEEP = -4.2;      // basement and tunnel floor
const TUNNEL_TOP = -1.8;
const TRENCH = -1.5;

/** A solid box from corner to corner. */
const solid = (x0, y0, z0, x1, y1, z1, material) => brushes.push({
  pos: [r2((x0 + x1) / 2), r2((y0 + y1) / 2), r2((z0 + z1) / 2)],
  size: [r2(x1 - x0), r2(y1 - y0), r2(z1 - z0)], material,
});
/** A solid box standing on y. */
const box = (x, y, z, w, h, d, material) => solid(x - w / 2, y, z - d / 2, x + w / 2, y + h, z + d / 2, material);
/** Scenery, given the same way: centre in plan, bottom in height. */
const deco = (shape, x, y, z, w, h, d, material, rot) => decor.push({
  shape, pos: [r2(x), r2(y + h / 2), r2(z)], size: [w, h, d], material, ...(rot ? { rot } : {}),
});

/** Fill a rectangle minus holes with as few boxes as is easy. */
function fillAround(area, holes, y0, y1, material) {
  const xs = [...new Set([area.x0, area.x1, ...holes.flatMap((h) => [h.x0, h.x1])])]
    .filter((x) => x >= area.x0 && x <= area.x1).sort((a, b) => a - b);
  const zs = [...new Set([area.z0, area.z1, ...holes.flatMap((h) => [h.z0, h.z1])])]
    .filter((z) => z >= area.z0 && z <= area.z1).sort((a, b) => a - b);
  let open = [];
  for (let j = 0; j < zs.length - 1; j++) {
    const row = [];
    for (let i = 0; i < xs.length - 1; i++) {
      const cx = (xs[i] + xs[i + 1]) / 2, cz = (zs[j] + zs[j + 1]) / 2;
      if (holes.some((h) => cx > h.x0 && cx < h.x1 && cz > h.z0 && cz < h.z1)) continue;
      const last = row[row.length - 1];
      if (last && last.x1 === xs[i]) last.x1 = xs[i + 1];
      else row.push({ x0: xs[i], x1: xs[i + 1], z0: zs[j], z1: zs[j + 1] });
    }
    // Grow a run downward while the next row has exactly the same run.
    const next = [];
    for (const run of row) {
      const above = open.find((o) => o.x0 === run.x0 && o.x1 === run.x1);
      if (above) { above.z1 = run.z1; next.push(above); open = open.filter((o) => o !== above); }
      else next.push(run);
    }
    for (const done of open) solid(done.x0, y0, done.z0, done.x1, y1, done.z1, material);
    open = next;
  }
  for (const done of open) solid(done.x0, y0, done.z0, done.x1, y1, done.z1, material);
}

/* ================= underground ================= */
const rect = (x0, z0, x1, z1) => ({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), z0: Math.min(z0, z1), z1: Math.max(z0, z1) });
const WELL = [-2.6, -19.1], SHED_A = [-23.1, -43.9], SHED_B = [29.9, -44.2];
const T = 1.2; // half a tunnel's width
const alongX = (x0, x1, z) => rect(x0 - (x0 < x1 ? T : -T), z - T, x1 + (x0 < x1 ? T : -T), z + T);
const alongZ = (x, z0, z1) => rect(x - T, z0, x + T, z1 - T);

// Storage and wood shop on the west, the big room, then the bunker.
const basement = [
  rect(-17.6, -9.7, 0, 1.9), rect(-17.6, 1.8, -12.8, 6.2), rect(-0.1, -12.8, 5.6, 1.7),
  rect(6, -12.8, 9.1, -0.5), rect(5.6, -4, 6, -2.2),
];
const tunnels = [
  // Basement to the well house.
  alongZ(WELL[0], -9.7, WELL[1]),
  // Basement to the shed.
  alongZ(-15, -9.7, -33), alongX(-15, SHED_A[0], -33), alongZ(SHED_A[0], -33, SHED_A[1]),
  // Bunker to the far shed.
  alongZ(7.5, -12.8, -31), alongX(7.5, SHED_B[0], -31), alongZ(SHED_B[0], -31, SHED_B[1]),
  // Shed to shed, with a dog-leg so it is not one long rifle range.
  alongX(SHED_A[0], -6, SHED_A[1]), alongZ(-6, SHED_A[1], -50), alongX(-6, 12, -50),
  rect(12 - T, -50 - T, 12 + T, SHED_B[1] + T), alongX(12, SHED_B[0], SHED_B[1]),
];
const SHAFT = 0.85;
const shafts = [WELL, SHED_A, SHED_B].map(([x, z]) => rect(x - SHAFT, z - SHAFT, x + SHAFT, z + SHAFT));
const trenches = [
  rect(-16, -24.4, -4, -22.4), rect(-6, -29.6, -4, -22.4), rect(-6, -29.6, 11, -27.6),
  rect(9, -36.5, 11, -27.6), rect(-10, -36.5, 11, -34.5), rect(-10, -40.6, -8, -34.5),
];

const deep = [...basement, ...tunnels, ...shafts];
const mid = [...basement, ...shafts];
const top = [...mid, ...trenches];
const ALL = { ...EDGE };
// Concrete around the basement, dirt everywhere else.
// All of it hides under the house, so no lawn turns to concrete.
const shells = [rect(-18.1, -10.2, 9.6, 2.2), rect(-18.1, 2.2, -12.3, 6.7), rect(0.3, -13.3, 9.6, -10.2)];
solid(ALL.x0, DEEP - 0.8, ALL.z0, ALL.x1, DEEP, ALL.z1, 'earth');
for (const [y0, y1, holes, dirt] of [
  [DEEP, TUNNEL_TOP, deep, 'earth'], [TUNNEL_TOP, TRENCH, mid, 'earth'],
  [TRENCH, -0.15, top, 'dirt'], [-0.15, 0, top, 'grass'],
]) {
  fillAround(ALL, [...holes, ...shells], y0, y1, dirt);
  for (const s of shells) fillAround(s, holes, y0, y1, 'concrete');
}
for (const b of basement) solid(b.x0, DEEP, b.z0, b.x1, DEEP + 0.04, b.z1, 'concrete');

// Pit props and a bulb every few metres.
const prop = (x, z, across) => {
  for (const s of [-1, 1]) {
    const px = across ? x : x + s * (T - 0.08), pz = across ? z + s * (T - 0.08) : z;
    deco('box', px, DEEP, pz, 0.16, 2.4, 0.16, 'timber');
  }
  deco('box', x, TUNNEL_TOP - 0.16, z, across ? 0.18 : T * 2, 0.16, across ? T * 2 : 0.18, 'timber');
  deco('sphere', x, TUNNEL_TOP - 0.42, z, 0.2, 0.24, 0.2, 'bulb');
};
for (const t of tunnels) {
  const w = t.x1 - t.x0, d = t.z1 - t.z0;
  if (w > d) for (let x = t.x0 + 2.8; x < t.x1 - 1.5; x += 4.5) prop(x, (t.z0 + t.z1) / 2, true);
  else for (let z = t.z0 + 2.8; z < t.z1 - 1.5; z += 4.5) prop((t.x0 + t.x1) / 2, z, false);
}

const node = (id, x, y, z, tag = 'ground') => { nodes.push({ id, pos: [r2(x), r2(y), r2(z)], tags: [tag] }); return id; };
const link = (from, to, kind = 'walk') => links.push({ from, to, kind });

/** Rungs you can see, a volume you can climb. */
function ladder(x, z, y0, y1, side, depth = 0.5) {
  const [dx, dz] = side;
  const lx = x + dx * depth, lz = z + dz * depth;
  for (const s of [-0.28, 0.28]) deco('box', lx + dz * s, y0, lz + dx * s, 0.07, y1 - y0, 0.07, 'timber');
  for (let y = y0 + 0.3; y < y1; y += 0.4) deco('box', lx, y, lz, dz ? 0.6 : 0.06, 0.06, dz ? 0.06 : 0.6, 'timber');
}
const climb = (x, z, w, d, y0, y1, face) => ladders.push({ pos: [r2(x), r2((y0 + y1) / 2), r2(z)], size: [w, r2(y1 - y0), d], face });

/* ================= well house ================= */
{
  const [x, z] = WELL;
  const o = 1.15, h = 0.9;
  solid(x - o, 0, z - o, x + o, h, z - SHAFT, 'siding');
  solid(x - o, 0, z + SHAFT, x + o, h, z + o, 'siding');
  solid(x - o, 0, z - SHAFT, x - SHAFT, h, z + SHAFT, 'siding');
  solid(x + SHAFT, 0, z - SHAFT, x + o, h, z + SHAFT, 'siding');
  // The flat roof, flipped open and leaning on the back.
  deco('box', x, 0.05, z - o - 0.45, 2.5, 2.3, 0.12, 'roofing', [-16, 0, 0]);
  ladder(x, z, DEEP, h, [0, -1], 0.78);
  climb(x, z, 1.4, 1.4, DEEP, h + 0.5, [0, -1]);
  node('well_down', x, DEEP, z, 'tunnel'); node('well_up', x, 0, z + 2.3);
  link('well_down', 'well_up', 'ladder');
}

/* ================= sheds ================= */
function shed(name, [x, z], doorSide) {
  const w = 5.6, d = 5, h = 2.7;
  const x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2;
  fillAround(rect(x0, z0, x1, z1), [rect(x - SHAFT, z - SHAFT, x + SHAFT, z + SHAFT)], 0, 0.15, 'boards');
  solid(x0, 0, z0, x1, h, z0 + 0.15, 'redwood');
  solid(x0, 0, z0, x0 + 0.15, h, z1, 'redwood'); solid(x1 - 0.15, 0, z0, x1, h, z1, 'redwood');
  const dx = x + doorSide * 1.4;
  solid(x0, 0, z1 - 0.15, dx - 1, h, z1, 'redwood'); solid(dx + 1, 0, z1 - 0.15, x1, h, z1, 'redwood');
  solid(dx - 1, 2.35, z1 - 0.15, dx + 1, h, z1, 'redwood');
  roof(x, z, w + 0.5, d + 0.5, h, 1.3);
  deco('box', dx + doorSide, 0.15, z1 + 0.72, 0.08, 2.1, 1.4, 'white', [0, doorSide * 12, 0]);
  // Shelf and clutter along the back.
  box(x, 1, z0 + 0.45, w - 0.5, 0.08, 0.6, 'timber');
  for (const [i, m] of ['red', 'blue', 'yellow', 'metal'].entries()) deco('cylinder', x - 1.8 + i * 1.1, 1.08, z0 + 0.45, 0.35, 0.4, 0.35, m);
  box(x - doorSide * 2.1, 0.15, z1 - 0.9, 0.8, 0.8, 1.1, 'crate');
  ladder(x, z, DEEP, 0.15, [0, -1], 0.78);
  climb(x, z, 1.4, 1.4, DEEP, 0.75, [0, -1]);
  node(`${name}_down`, x, DEEP, z, 'tunnel'); node(`${name}_in`, x + doorSide * 1.4, 0.15, z + 1.5);
  node(`${name}_out`, dx, 0, z1 + 1.8);
  link(`${name}_down`, `${name}_in`, 'ladder'); link(`${name}_in`, `${name}_out`);
}

/** A pitched roof you can see, with hidden steps inside it you can walk on. */
function roof(x, z, w, d, y, rise, along = 'x') {
  const span = along === 'x' ? d : w;
  if (along === 'x') deco('gable', x, y, z, w, rise, d, 'roofing');
  else deco('gable', x, y, z, d, rise, w, 'roofing', [0, 90, 0]);
  const n = Math.ceil(rise / 0.4);
  for (let i = 0; i < n; i++) {
    const s = span * (1 - (i + 0.5) / n), h = rise / n;
    if (along === 'x') box(x, y + i * h, z, w, h, s, 'clip');
    else box(x, y + i * h, z, s, h, d, 'clip');
  }
}
shed('shedA', SHED_A, 1);
shed('shedB', SHED_B, -1);

/* ================= the house ================= */
/** A wall with holes in it. `gaps` are {at, w, lo, hi}, heights absolute. */
function wall(axis, fixed, from, to, y0, y1, thick, material, gaps = []) {
  const put = (a, b, lo, hi) => {
    if (b - a < 0.01 || hi - lo < 0.01) return;
    if (axis === 'x') solid(a, lo, fixed - thick / 2, b, hi, fixed + thick / 2, material);
    else solid(fixed - thick / 2, lo, a, fixed + thick / 2, hi, b, material);
  };
  let at = from;
  for (const g of [...gaps].sort((p, q) => p.at - q.at)) {
    put(at, g.at - g.w / 2, y0, y1);
    put(g.at - g.w / 2, g.at + g.w / 2, y0, Math.max(y0, g.lo));
    put(g.at - g.w / 2, g.at + g.w / 2, g.hi, y1);
    at = g.at + g.w / 2;
  }
  put(at, to, y0, y1);
}
const door = (at, w = 1.5) => ({ at, w, lo: FLOOR, hi: FLOOR + 2.3, door: true });
const pane = (at, w, lo = 1.35, hi = 2.85) => ({ at, w, lo, hi });

/** Brick outside, plaster inside, trim and glass in the windows. */
function outer(axis, fixed, from, to, facing, gaps = []) {
  wall(axis, fixed + facing * 0.1, from, to, 0, CEIL + 0.2, 0.24, 'brick', gaps);
  wall(axis, fixed - facing * 0.08, from, to, FLOOR, CEIL, 0.12, 'plaster', gaps);
  for (const g of gaps) {
    const f = fixed + facing * 0.16, mid = (g.lo + g.hi) / 2, h = g.hi - g.lo;
    const bar = (a, y, w, bh) => (axis === 'x'
      ? deco('box', a, y - bh / 2, f, w, bh, 0.2, 'white') : deco('box', f, y - bh / 2, a, 0.2, bh, w, 'white'));
    for (const s of [-1, 1]) bar(g.at + s * g.w / 2, mid, 0.12, h + 0.12);
    bar(g.at, g.hi, g.w + 0.12, 0.12);
    if (g.door) continue;
    bar(g.at, g.lo, g.w + 0.3, 0.12);
    bar(g.at, mid, g.w, 0.05);
    if (axis === 'x') deco('box', g.at, g.lo, fixed, g.w, h, 0.03, 'glass');
    else deco('box', fixed, g.lo, g.at, 0.03, h, g.w, 'glass');
    if (g.w > 2) for (const s of [-1, 1]) {
      if (axis === 'x') deco('box', g.at + s * (g.w / 2 + 0.38), g.lo, f + facing * 0.08, 0.45, h, 0.07, 'shutter');
    }
  }
}

const W = -18.1, E = 9.55, MID = 0.35, FRONT = 2.3, BACK = -10.1, KBACK = -13.2, GX = -12.3, GZ = 6.7;
const stairHole = rect(0.35, -5.9, 5.7, -4.1); // out to the walls: any lip is a ledge
// Floors and ceilings, in the same three blocks the house is made of.
solid(W, 0, BACK, MID, FLOOR, FRONT, 'boards');
solid(W, 0, FRONT, GX, FLOOR, GZ, 'boards');
solid(MID, 0, KBACK, 5.9, FLOOR, -5.9, 'tiles');
solid(5.9, 0, KBACK, E, FLOOR, -5.9, 'boards');
fillAround(rect(MID, -5.9, E, 2.1), [stairHole], 0, FLOOR, 'boards');
solid(W, CEIL, BACK, MID, CEIL + 0.2, FRONT, 'ceiling');
solid(W, CEIL, FRONT, GX, CEIL + 0.2, GZ, 'ceiling');
solid(MID, CEIL, KBACK, E, CEIL + 0.2, 2.1, 'ceiling');

outer('x', FRONT, GX, MID, 1, [door(-9.6, 1.7), pane(-3.8, 3.4)]);
outer('x', GZ, W, GX, 1, [pane(-15.2, 2.9)]);
outer('z', GX, FRONT, GZ, 1);
outer('z', W, BACK, GZ, -1, [pane(-6.6, 1.2), pane(-1, 0.8, 1.9), pane(4.4, 1.2)]);
outer('x', BACK, W, MID, -1, [pane(-14.6, 1.7), pane(-8.8, 1.7), pane(-3.2, 1.7)]);
outer('x', KBACK, MID, E, -1, [door(1.75, 1.6), pane(5.4, 3.2), pane(8.4, 1.4)]);
outer('z', MID, KBACK, BACK, -1);
outer('x', 2.1, MID, 7.5, 1, [pane(4.1, 3.2)]);
outer('z', 7.5, -0.1, 2.1, 1);
outer('x', -0.1, 7.5, E, 1, [door(8.5, 1.4)]);
outer('z', E, KBACK, -0.1, 1, [pane(-6.5, 1.3)]);

const inner = (axis, fixed, from, to, gaps, m = 'plaster') => wall(axis, fixed, from, to, FLOOR, CEIL, 0.18, m, gaps);
// Drawn from the owner's floor plan. Boys' and girls' rooms along the back,
// with the hall in front of them.
inner('x', -4.7, W, -6, [door(-13), door(-8.6)]);
inner('z', -11.5, BACK, -4.7, [], 'wallpaper');
inner('z', -6, BACK, -4.7, []);
// Bathroom, the way through to the master, and the walk-in closet.
inner('x', -3, W, -10.7, [door(-16.7, 1.4), door(-14.1, 1.7)]);
inner('z', -15.4, -3, FRONT, []);
inner('x', FRONT, W, -15.4, []);
inner('z', -12.9, -3, FRONT, [door(0.4, 1.4)]);
inner('x', FRONT, -12.9, GX, []);
inner('z', -10.7, -3, FRONT, []);
// The bit of wall that makes the front door an entry.
inner('z', -8.2, 0, FRONT, []);
// Dining room through to the kitchen; the living room runs on underneath.
inner('z', MID, BACK, -4.1, [door(-8, 2.8)]);
// Basement stairs, boxed in and entered from the front room.
inner('x', -5.9, MID, 5.8, []);
inner('x', -4.1, MID, 5.8, []);
inner('z', 5.9, -4.1, 2.1, [], 'wallpaper');

roof((W + MID) / 2, (BACK + FRONT) / 2, MID - W + 0.7, FRONT - BACK + 0.9, CEIL + 0.2, 2.7);
roof((MID + E) / 2, (KBACK + 2.1) / 2, E - MID + 0.7, 2.1 - KBACK + 0.9, CEIL + 0.2, 3.4);
roof((W + GX) / 2, 2.4, GX - W + 0.7, 9.4, CEIL + 0.2, 1.9, 'z');
box(1.3, 6, 3.2 - 0.9, 1, 3.2, 1.2, 'brick');

// Front porch, side porch and back step.
solid(-11.8, 0, FRONT + 0.2, -6, 0.42, 6.1, 'stone');
solid(-11.2, 0, 6.1, -8.8, 0.22, 6.6, 'stone');
box(-9, 3.1, 4.3, 6.2, 0.18, 4, 'ceiling');
for (const x of [-11.6, -6.2]) box(x, 0.42, 5.9, 0.2, 2.68, 0.2, 'white');
solid(7.7, 0, 0.1, 9.5, 0.4, 1.7, 'stone');
box(9.3, 0, 1.6, 0.45, 3.7, 0.45, 'brick');
solid(0.7, 0, -14.4, 2.8, 0.25, KBACK - 0.1, 'stone');
box(4.7, 0, -17.1, 8.2, 0.12, 5, 'stone');

// Down to the basement from the front room. The twelfth step is the floor.
for (let i = 0; i < 11; i++) solid(5.7 - (i + 1) * 0.46, DEEP, -5.8, 5.7 - i * 0.46, FLOOR - (i + 1) * 0.3917, -4.2, 'boards');
node('stairs_top', 6.9, FLOOR, -5, 'house'); node('stairs_low', -0.6, DEEP + 0.04, -5, 'basement');
link('stairs_top', 'stairs_low');

/* ---------------- furniture ---------------- */
const F = FLOOR;
const leg = (x, z, y, h, m = 'timber') => deco('box', x, y, z, 0.1, h, 0.1, m);
function table(x, z, w, d, h, m = 'timber', y = F) {
  box(x, y + h - 0.1, z, w, 0.1, d, m);
  for (const a of [-1, 1]) for (const b of [-1, 1]) leg(x + a * (w / 2 - 0.12), z + b * (d / 2 - 0.12), y, h - 0.1, m);
}
function chair(x, z, turn, m = 'timber') {
  box(x, F, z, 0.5, 0.5, 0.5, m);
  deco('box', x + Math.sin(turn) * 0.22, F + 0.5, z + Math.cos(turn) * 0.22, 0.5, 0.6, 0.08, m, [0, turn * 57.3, 0]);
}
function bed(x, z, quilt, bunk = false) {
  box(x, F, z, 1.5, 0.45, 2.5, 'timber');
  deco('box', x, F + 0.42, z + 0.15, 1.45, 0.2, 2.15, quilt);
  deco('box', x, F + 0.42, z - 1, 1.1, 0.26, 0.45, 'white');
  deco('box', x, F, z - 1.28, 1.6, 1.1, 0.1, 'timber');
  if (!bunk) return;
  box(x, F + 1.45, z, 1.5, 0.2, 2.5, 'timber');
  deco('box', x, F + 1.63, z + 0.15, 1.45, 0.16, 2.15, quilt);
  for (const a of [-0.72, 0.72]) for (const b of [-1.22, 1.22]) leg(x + a, z + b, F, 2.1);
}
const picture = (x, z, m) => deco('box', x, 1.9, z, 0.7, 0.9, 0.05, m);
// Living room: couch facing the television.
box(-3.2, F, -2.6, 3.4, 0.5, 1.1, 'couch'); box(-3.2, F + 0.5, -3.02, 3.4, 0.5, 0.28, 'couch');
for (const s of [-1.6, 1.6]) box(-3.2 + s, F, -2.6, 0.3, 0.75, 1.1, 'couch');
table(-3.2, -0.7, 1.6, 0.7, 0.5); deco('box', -3.2, F + 0.01, -0.8, 5, 0.03, 3, 'rug');
box(0.4, F, 1.75, 1.9, 0.6, 0.6, 'timber'); box(0.4, F + 0.6, 1.8, 1.5, 0.95, 0.4, 'dark');
deco('box', 0.4, F + 0.68, 1.58, 1.3, 0.78, 0.03, 'screen');
box(3, F, -3.75, 2.4, 2.1, 0.45, 'timber'); box(5.2, F, 0.9, 1, 0.95, 1.1, 'red');
box(-7.6, F, 1.7, 0.9, 0.9, 0.8, 'timber');
// Dining room, which is where homework happens.
table(-3.2, -7.8, 3, 1.5, 0.85);
for (const x of [-4.2, -2.2]) { chair(x, -9.1, Math.PI); chair(x, -6.5, 0); }
deco('box', -2.4, F + 0.85, -7.7, 0.35, 0.04, 0.45, 'white', [0, 15, 0]); deco('box', -3.7, F + 0.85, -7.9, 0.3, 0.08, 0.4, 'blue', [0, -20, 0]);
// Kitchen: counter under Mom's window, stove and fridge backed onto the stairs.
box(5.2, F, KBACK + 0.6, 4.2, 0.95, 0.85, 'cabinet'); box(5.2, F + 0.95, KBACK + 0.6, 4.3, 0.07, 0.9, 'counter');
deco('box', 5.4, F + 1.0, KBACK + 0.6, 1.1, 0.05, 0.55, 'metal'); deco('cylinder', 5.4, F + 1.02, KBACK + 0.32, 0.06, 0.4, 0.06, 'metal');
for (let i = 0; i < 6; i++) deco('cylinder', 6.6, F + 1.02 + i * 0.05, KBACK + 0.6, 0.34, 0.04, 0.34, 'white');
box(1.2, F, -6.5, 1.1, 2.1, 0.9, 'white'); deco('box', 1.55, F + 0.9, -6.98, 0.06, 0.9, 0.05, 'metal');
box(2.5, F, -6.5, 1, 1, 0.85, 'white'); deco('box', 2.5, F + 0.2, -6.94, 0.75, 0.5, 0.04, 'dark');
box(4.2, F, -6.5, 2, 0.95, 0.85, 'cabinet'); box(4.2, F + 0.95, -6.5, 2.1, 0.07, 0.9, 'counter');
deco('sphere', 4.2, F + 1.02, -6.5, 0.4, 0.25, 0.4, 'yellow');
// Front room.
box(9, F, -9, 1, 0.5, 2.8, 'green'); box(9.32, F + 0.5, -9, 0.28, 0.5, 2.8, 'green');
box(9.1, F, -3.6, 0.6, 1.2, 2, 'timber'); deco('box', 8.76, F + 0.72, -3.6, 0.2, 0.06, 1.8, 'white');
deco('box', 7.8, F + 0.01, -8.6, 2.4, 0.03, 3.4, 'rug');
deco('cylinder', 9.1, F, -12.6, 0.08, 1.5, 0.08, 'metal'); deco('cone', 9.1, F + 1.4, -12.6, 0.6, 0.5, 0.6, 'bulb');
// Boys' room, girls' room, master, closet, bathroom.
bed(-17, -8.5, 'blue', true); bed(-14.6, -8.5, 'red', true); bed(-12.4, -8.5, 'green', true);
box(-17.3, F, -5.6, 1, 0.6, 1, 'yellow');
bed(-10.5, -8.5, 'magnolia', true); table(-7.2, -9.5, 1.5, 0.7, 0.8); box(-6.5, F, -7.2, 0.6, 1.2, 1.4, 'white');
bed(-17, 4.6, 'rug'); box(-13.2, F, 6.1, 1.5, 1, 0.7, 'timber');
box(-11.1, F, 0.8, 0.6, 1.9, 2.6, 'crate');
for (const [i, m] of ['red', 'blue', 'white', 'yellow', 'green'].entries()) deco('box', -12.4, F + 0.9, 1.4 + i * 0.16, 0.5, 1, 0.08, m);
box(-17.2, F, 1.5, 1.5, 0.6, 1.3, 'white'); box(-15.9, F, 0.4, 0.6, 0.9, 1, 'white'); box(-17.6, F, -0.4, 0.7, 0.5, 0.5, 'white');
for (const [x, m] of [[-15.2, 'blue'], [-11, 'red'], [-6.9, 'yellow']]) picture(x, -4.56, m);

// Basement.
const B = DEEP + 0.04;
// Storage and shop behind a curtain, with a way through into each.
for (const [z0, z1] of [[-9.7, -7.4], [-5.6, -1.6], [0.2, 1.9]]) solid(-10.55, B, z0, -10.45, -0.3, z1, 'curtain');
solid(-10.6, -0.3, -9.7, -10.4, 0, 1.9, 'timber');
wall('x', -3.7, -17.6, -10.5, B, 0, 0.2, 'boards', [{ at: -12, w: 1.6, lo: B, hi: B + 2.3 }]);
for (const [x, z, h] of [[-17, -9, 1.2], [-17, -7.6, 2], [-17, -5, 1.2], [-13, -9.1, 1.2], [-11.7, -9, 1.9]]) box(x, B, z, 1.2, h, 1.2, 'crate');
box(-17.1, B, 0, 1, 1, 3.4, 'timber'); deco('box', -17.55, B + 1.4, 0, 0.06, 1.1, 3.2, 'boards');
table(-14.6, 3.9, 1.8, 1.2, 0.95, 'metal', B); deco('cylinder', -14.6, B + 0.8, 3.9, 0.7, 0.04, 0.7, 'white', [0, 0, 90]);
for (let i = 0; i < 5; i++) deco('box', -13.1 - i * 0.12, B, 5.9, 0.08, 2.6 - i * 0.2, 0.25, 'timber');
// Big room: ping-pong, furnace, washer and dryer, a couch.
table(-6, -1.4, 3.2, 1.8, 0.9, 'green', B); deco('box', -6, B + 0.9, -1.4, 0.03, 0.18, 1.9, 'white');
box(-9.5, B, -8.9, 1.4, 2.2, 1.4, 'metal'); deco('cylinder', -9.5, B + 2.2, -8.9, 0.5, 1.9, 0.5, 'metal');
for (const x of [1.4, 2.5]) { box(x, B, -12.3, 1, 1, 0.9, 'white'); deco('cylinder', x, B + 0.2, -11.84, 0.6, 0.6, 0.05, 'dark', [90, 0, 0]); }
box(2.6, B, 1.1, 3, 0.55, 1.1, 'couch'); box(2.6, B + 0.55, 1.5, 3, 0.45, 0.28, 'couch');
// The bunker: shelves of cans, a cot, sandbags facing the door.
box(8.75, B, -9, 0.6, 2.2, 4, 'timber');
for (let j = 0; j < 3; j++) for (let i = 0; i < 7; i++) deco('cylinder', 8.42, B + 0.35 + j * 0.65, -10.6 + i * 0.52, 0.26, 0.34, 0.26, ['metal', 'red', 'yellow'][(i + j) % 3]);
box(8.5, B, -1.7, 1, 0.5, 2.2, 'couch'); box(8.2, B, -5.6, 1.2, 1, 0.7, 'stone');
for (const [x, z] of [[-14, -6.6], [-14.5, 1], [-6, -1.4], [-4, -7], [3, -9], [7.5, -4]]) deco('sphere', x, -0.45, z, 0.25, 0.3, 0.25, 'bulb');
for (const [x, z] of [[-7.6, -4.6], [-0.2, -9.6]]) box(x, B, z, 0.3, -B, 0.3, 'metal');

/* ================= the yard ================= */
function trunk(x, z, w, h) { deco('cylinder', x, 0, z, w, h, w, 'bark'); box(x, 0, z, w * 0.75, h, w * 0.75, 'clip'); }
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function evergreen(x, z, s = 1) {
  trunk(x, z, 0.6 * s, 3 * s);
  for (const [y, w, h] of [[0.7, 4.4, 4.6], [3.2, 3.5, 4.2], [5.8, 2.4, 3.8]]) deco('cone', x, y * s, z, w * s, h * s, w * s, 'evergreen', [0, r2(rnd() * 360), 0]);
}
function broadleaf(x, z, s = 1, m = 'foliage') {
  trunk(x, z, 0.7 * s, 4.2 * s);
  for (let i = 0; i < 4; i++) {
    const a = i * 1.57 + rnd(), w = (3.4 + rnd()) * s;
    deco('sphere', x + Math.cos(a) * 1.5 * s, (3 + rnd() * 1.2) * s, z + Math.sin(a) * 1.5 * s, w, w * 0.85, w, m, [0, r2(rnd() * 360), 0]);
  }
  deco('sphere', x, 4.6 * s, z, 4 * s, 3.4 * s, 4 * s, m);
}
// Evergreens two deep across the back and down the west side, one deep east.
for (let i = 0; i < 17; i++) {
  const x = -41 + i * 5.1;
  evergreen(x, -58 + rnd() * 1.2, 1.15 + rnd() * 0.45);
  if (i < 16) evergreen(x + 2.5, -54.6 + rnd() * 1.2, 0.9 + rnd() * 0.35);
}
for (let i = 0; i < 16; i++) {
  const z = -50 + i * 5.2;
  evergreen(-42 + rnd(), z, 1.1 + rnd() * 0.5);
  if (i % 2 === 0) evergreen(-38 + rnd() * 1.4, z + 2.4, 0.9 + rnd() * 0.4);
  if (i % 2 === 1) broadleaf(41 + rnd(), z, 1.1 + rnd() * 0.4); else evergreen(41.5, z, 1.2 + rnd() * 0.4);
}
broadleaf(0, 21, 1, 'magnolia'); broadleaf(-15.5, 24, 0.95, 'blossom'); broadleaf(-30, 17, 1.4); broadleaf(33, 20, 1.2);
evergreen(-31.5, 0.5, 1.2); evergreen(-32, 9, 1.1);

// The tall oak, first branches fifteen feet up, with the fort in it.
const OAK = [22.1, -27.8], FORT = 6;
{
  const [x, z] = OAK;
  deco('cylinder', x, 0, z, 1.7, 18, 1.7, 'bark'); box(x, 0, z, 1.35, 18, 1.35, 'clip');
  for (const [dx, y, dz, w] of [[4, 11, 1, 7], [-4.4, 12, 2, 7], [1, 12.5, -5, 7], [-1, 11.5, 5, 6.5], [3.5, 16, -3, 7.5], [-3.6, 17, -2, 7.5], [0, 20, 1, 9]]) {
    deco('sphere', x + dx, y, z + dz, w, w * 0.75, w, 'foliage', [0, y * 31, 0]);
    deco('cylinder', x + dx / 2, y - 0.6, z + dz / 2, 0.35, Math.hypot(dx, dz), 0.35, 'bark', [0, r2(Math.atan2(dx, dz) * 57.3), 0].map((v, i) => (i === 0 ? 72 : v)));
  }
  const p = rect(x - 3.2, z - 3.2, x + 3.2, z + 3.2), hatch = rect(x - 1.05, z + 0.75, x + 1.05, z + 2.6);
  fillAround(p, [hatch], FORT, FORT + 0.2, 'boards');
  const y = FORT + 0.2;
  wall('x', p.z0 + 0.1, p.x0, p.x1, y, y + 2.2, 0.16, 'timber', [{ at: x, w: 3, lo: y + 0.95, hi: y + 1.8 }]);
  wall('z', p.x0 + 0.1, p.z0, p.z1, y, y + 2.2, 0.16, 'timber', [{ at: z, w: 3, lo: y + 0.95, hi: y + 1.8 }]);
  wall('z', p.x1 - 0.1, p.z0, p.z1, y, y + 1, 0.16, 'timber');
  wall('x', p.z1 - 0.1, p.x0, p.x1, y, y + 1, 0.16, 'timber', [{ at: x + 2.2, w: 1.4, lo: y, hi: y + 1 }]);
  for (const a of [-3, 3]) for (const b of [-3, 3]) {
    deco('box', x + a, y, z + b, 0.18, 2.4, 0.18, 'timber');
    box(x + a, 0, z + b, 0.28, FORT, 0.28, 'timber');
  }
  // Two halves of a roof either side of the trunk.
  for (const s of [-1, 1]) deco('box', x + s * 1.9, y + 2.55, z, 3.9, 0.12, 6.9, 'roofing', [0, 0, -s * 14]);
  box(x - 2.4, y, z - 2.5, 1, 0.6, 0.8, 'crate');
  ladder(x, z + 0.95, 0, FORT + 0.9, [0, -1], 0.05);
  climb(x, z + 1.5, 1.6, 1.5, 0, FORT + 0.75);
  node('fort_low', x, 0, z + 2.6); node('fort_top', x + 2, y, z + 1.4, 'high'); link('fort_low', 'fort_top', 'ladder');
}

// Trench steps at each open end, and planks holding the sides up.
const steps = (x, z, dx, dz) => { for (let i = 0; i < 3; i++) box(x + dx * i * 0.55, TRENCH, z + dz * i * 0.55, dx ? 0.55 : 2, 1.125 - i * 0.375, dx ? 2 : 0.55, 'dirt'); };
steps(-15.72, -23.4, 1, 0); steps(-9, -40.32, 0, 1);
steps(10, -27.88, 0, -1);
for (const t of trenches) {
  const w = t.x1 - t.x0, d = t.z1 - t.z0;
  if (w > d) for (let x = t.x0 + 3; x < t.x1 - 2.4; x += 2.6) deco('box', x, TRENCH, t.z0 + 0.04, 0.14, 1.6, 0.08, 'timber');
  else for (let z = t.z0 + 2.4; z < t.z1 - 2.4; z += 2.6) deco('box', t.x0 + 0.04, TRENCH, z, 0.08, 1.6, 0.14, 'timber');
}
// Sandbag-height spoil thrown up beside them.
for (const [x, z, w, d] of [[-10, -21.7, 6, 0.9], [2.5, -26.9, 7, 0.9], [11.7, -32, 0.9, 5], [0, -37.2, 8, 0.9]]) {
  box(x, 0, z, w, 0.5, d, 'dirt'); box(x, 0.5, z, w * 0.8, 0.35, d * 0.65, 'dirt');
}
for (const [id, x, z] of [['a', -13.2, -23.4], ['b', -5, -23.4], ['c', -5, -28.6], ['d', 3, -28.6], ['e', 10, -31.5], ['f', 10, -35.5], ['g', 3.5, -35.5], ['g2', -3, -35.5], ['h', -9, -35.5], ['i', -9, -38]]) node(`trench_${id}`, x, TRENCH, z, 'trench');
node('trench_w', -17.4, 0, -23.4); node('trench_n', -9, 0, -42); node('trench_out', 10, 0, -26);
link('trench_a', 'trench_w'); link('trench_i', 'trench_n'); link('trench_e', 'trench_out');

// Dirt berm with old tires along it.
box(-1.3, 0, -46.2, 17, 0.5, 4, 'dirt'); box(-1.3, 0.5, -46.2, 15.5, 0.45, 2.9, 'dirt'); box(-1.3, 0.95, -46.2, 13.5, 0.45, 1.8, 'dirt');
for (let i = 0; i < 8; i++) deco('cylinder', -7.6 + i * 1.8, i % 2 ? 0.35 : 0, -44.05, 0.85, 0.26, 0.85, 'dark', [78, 0, 0]);
// Above-ground pool.
{
  const [x, z] = [16, -38.5];
  deco('cylinder', x, 0, z, 7, 1.35, 7, 'poolwall'); deco('cylinder', x, 1.3, z, 6.7, 0.08, 6.7, 'water');
  box(x, 0, z, 6.4, 1.38, 3, 'clip'); box(x, 0, z, 3, 1.38, 6.4, 'clip'); box(x, 0, z, 5, 1.38, 5, 'clip');
  for (let i = 0; i < 14; i++) deco('cylinder', x + Math.cos(i * 0.449) * 3.55, 0, z + Math.sin(i * 0.449) * 3.55, 0.12, 1.45, 0.12, 'white');
}
// Beam swing set.
{
  const [x, z] = [-23.5, -25];
  for (const s of [-2.2, 2.2]) for (const q of [-0.28, 0.28]) box(x + q, 0, z + s, 0.2, 3.8, 0.36, 'timber');
  box(x, 3.4, z + 0.9, 0.38, 0.38, 6.8, 'timber');
  // Parts hang from the pivot, because these move. Keep 3 m either side clear.
  const rope = (q, d, material) => ({ shape: 'cylinder', pos: [0, -1.4, q], size: [d, 2.8, d], material });
  for (const s of [-0.9, 0.9]) {
    swings.push({ pos: [x, 3.42, z + s], length: 2.8, parts: [rope(-0.28, 0.03, 'metal'), rope(0.28, 0.03, 'metal'),
      { shape: 'box', pos: [0, -2.8, 0], size: [0.25, 0.06, 0.66], material: 'dark' }] });
  }
  swings.push({ pos: [x, 3.42, z + 3.9], length: 2.8, parts: [rope(0, 0.05, 'rope'),
    { shape: 'cylinder', pos: [0, -2.8, 0], size: [0.55, 0.07, 0.55], material: 'red' }] });
}
// Trampolines that work.
for (const [x, z] of [[-13.6, -14.4], [-8, -14.4]]) {
  deco('cylinder', x, 0.8, z, 4.4, 0.16, 4.4, 'blue'); deco('cylinder', x, 0.9, z, 3.6, 0.08, 3.6, 'dark');
  for (let i = 0; i < 6; i++) deco('cylinder', x + Math.cos(i * 1.047) * 2.1, 0, z + Math.sin(i * 1.047) * 2.1, 0.08, 0.9, 0.08, 'metal');
  box(x, 0, z, 3.6, 0.45, 3.6, 'clip'); box(x, 0.45, z, 3, 0.45, 3, 'clip');
  jumpPads.push({ pos: [x, 1.05, z], size: [2.6, 0.3, 2.6], launch: [0, 14.5, 0], boost: [18.5, 1.5, 23], hidden: true });
}
// Parking pad, driveway, the van, a basketball hoop.
solid(11, 0, -14, 27, 0.04, 4, 'asphalt'); solid(13, 0, 4, 18, 0.04, EDGE.z1, 'asphalt');
box(23.6, 0.4, -7, 2.3, 0.9, 5.4, 'van'); box(23.6, 1.3, -6.6, 2.1, 0.85, 4, 'van');
deco('box', 23.6, 1.38, -6.6, 2.16, 0.6, 3.6, 'dark');
for (const a of [-1.1, 1.1]) for (const b of [-1.8, 1.8]) deco('cylinder', 23.6 + a, -0.05, -7 + b, 0.75, 0.75, 0.3, 'dark', [0, 0, 90]);
box(19, 0, -13.4, 0.2, 3.4, 0.2, 'metal'); deco('box', 19, 2.9, -13.2, 1.8, 1.1, 0.08, 'white'); deco('cylinder', 19, 3.05, -12.8, 0.55, 0.05, 0.55, 'red');
// Vegetable garden down the west side: raised beds and a scarecrow of weeds.
for (const z of [-15, -11.6, -8.2]) {
  box(-28.5, 0, z, 6, 0.4, 1.8, 'timber'); deco('box', -28.5, 0.36, z, 5.7, 0.08, 1.5, 'dirt');
  for (let i = 0; i < 7; i++) deco('cone', -31 + i * 0.85, 0.42, z + (rnd() - 0.5) * 0.7, 0.4, 0.5 + rnd() * 0.5, 0.4, i % 3 ? 'foliage' : 'blossom');
}
// Woodpile, wheelbarrow-height cover, picnic table, grill, shrubs by the house.
for (let j = 0; j < 3; j++) for (let i = 0; i < 6 - j; i++) deco('cylinder', -20.6, 0.05 + j * 0.42, -4 + i * 0.5 + j * 0.25, 0.5, 2, 0.5, 'bark', [0, 0, 90]);
box(-20.6, 0, -2.75, 2, 1.3, 3, 'clip');
box(5.4, 0.12, -17.4, 2.4, 0.8, 1, 'timber'); for (const s of [-0.95, 0.95]) box(5.4, 0.12, -17.4 + s, 2.4, 0.45, 0.4, 'timber');
box(1.9, 0.12, -18.4, 0.9, 1, 0.6, 'dark');
for (const x of [-17, -15.2, -13.4]) box(x, 0, 7.7, 1.5, 0.9, 1, 'hedge');
for (const x of [-4.8, -3, -1.2, 2.4, 4.2, 6]) box(x, 0, 3.4, 1.5, 0.85, 1, 'hedge');
for (const [x, z] of [[-24, 14], [6, 13], [26, 12], [-8, 28]]) { box(x, 0, z, 2.2, 0.9, 1.4, 'stone'); box(x + 0.4, 0.9, z, 1.1, 0.5, 1, 'stone'); }
for (const [x, z] of [[32, -18], [-32, -36], [24, -52], [-18, -51.5]]) { box(x, 0, z, 1.5, 1.5, 1.5, 'crate'); box(x + 1.4, 0, z + 0.3, 1.2, 1.2, 1.2, 'crate'); }

// Board fence, then an invisible wall well above it.
for (const [x0, z0, x1, z1] of [[-44, -60, 44, -59.8], [-44, -60, -43.8, 36], [43.8, -60, 44, 36], [-44, 35.8, 44, 36]]) solid(x0, 0, z0, x1, 2.2, z1, 'fence');
for (const [x0, z0, x1, z1] of [[-45, -61, 45, -60], [-45, 36, 45, 37], [-45, -61, -44, 37], [44, -61, 45, 37]]) solid(x0, -5, z0, x1, 40, z1, 'clip');

/* ================= where the bots walk ================= */
for (const [id, x, z] of [
  ['entry', -9.5, 0.6], ['hall_w', -16.7, -3.85], ['hall_d', -14.1, -3.85], ['hall_a', -13, -3.85], ['hall_b', -8.6, -3.85], ['entry_n', -9.5, -2.4],
  ['boys', -13, -5.9], ['girls', -8.6, -6], ['bath', -16.7, -1.9], ['master_n', -14.1, 0.4], ['master', -14.6, 3.6], ['closet', -12, 0.4],
  ['living_w', -6.4, -2.6], ['living_f', -5.6, 0.8], ['living_n', -0.6, -3.7], ['living_m', -0.8, -1.2], ['living_e', 1.6, -1.4], ['living_x', 4.4, -1.4], ['dining_s', -1.2, -5.3], ['dining_w', -5.3, -5.4], ['dining_e', -0.7, -8],
  ['kitchen_w', 1.6, -8.4], ['kitchen_n', 1.75, -11], ['kitchen_m', 5, -9.6], ['front_n', 7.4, -9.6], ['front_s', 7.4, -2.4], ['side_in', 8.5, -1.2],
]) node(id, x, F, z, 'house');
node('front_out', -9.6, 0.42, 4.2); node('front_lawn', -9.8, 0, 8.4); node('side_out', 8.6, 0, 3.4); node('back_out', 1.75, 0.12, -15.6);
node('back_lawn', -0.4, 0, -16.8);
for (const [a, b] of [['entry', 'front_out'], ['front_out', 'front_lawn'], ['side_in', 'side_out'], ['kitchen_n', 'back_out'], ['back_out', 'back_lawn'],
  ['hall_a', 'boys'], ['hall_b', 'girls'], ['hall_w', 'bath'], ['hall_d', 'master_n'], ['master_n', 'closet'], ['dining_e', 'kitchen_w'],
  ['front_n', 'stairs_top'], ['front_s', 'stairs_top']]) link(a, b);
for (const [id, x, z] of [
  ['bm_store', -15, -8.4], ['bm_store_e', -12, -6.5], ['bm_shop', -12, -0.7], ['bm_shop_s', -15.6, 2], ['bm_nw', -9.2, -6.5], ['bm_sw', -9.2, -0.7],
  ['bm_well', -2.6, -8.4], ['bm_m', -4, -4.4], ['bm_s', -1, -2.6], ['bm_se', 4.4, -3.1], ['bm_ne', 2.8, -9],
  ['bunker_s', 7, -3.1], ['bunker_m', 6.9, -5.4], ['bunker_n', 7.5, -11.4],
  ['tw1', -15, -14], ['tw2', -15, -20], ['tw3', -15, -26], ['tw4', -15, -33], ['tw5', -23.1, -33], ['tw6', -23.1, -38.5],
  ['tl1', -2.6, -14], ['te1', 7.5, -17], ['te2', 7.5, -24], ['te3', 7.5, -31], ['te4', 12.5, -31], ['te5', 18, -31], ['te6', 24, -31], ['te7', 29.9, -31], ['te8', 29.9, -37.5],
  ['tc1', -17, -43.9], ['tc2', -11, -43.9], ['tc3', -6, -43.9], ['tc4', -6, -50], ['tc5', 0, -50], ['tc6', 6, -50], ['tc7', 12, -50], ['tc8', 12, -44.2], ['tc9', 18, -44.2], ['tc10', 24, -44.2],
]) node(id, x, DEEP, z, 'tunnel');

/* ================= spawns, pickups, chores, hiding places ================= */
for (const [x, y, z] of [
  [-34, 0, 26], [8, 0, 29], [35, 0, 28], [35, 0, -4], [34, 0, -52], [-10, 0, -53], [-34, 0, -52], [-34, 0, -20],
  [-13, F, -5.9], [-14.6, F, 3.6], [7.4, F, -10.6], [-15.6, DEEP + 0.05, 2], [7.4, DEEP + 0.05, -7.4], [22, 0, -20], [-22, 0, 8], [12, DEEP, -47],
]) spawns.push({ pos: [x, r2(y + 0.1), z], yaw: Math.round(Math.atan2(x, z + 14) * 1000) / 1000 });

const pickups = [
  { kind: 'health', amount: 50, pos: [-16.7, F + 0.5, -1.6], respawnSec: 25 },
  { kind: 'health', amount: 50, pos: [SHED_A[0] + 1.8, 0.6, SHED_A[1] - 0.5], respawnSec: 25 },
  { kind: 'health', amount: 50, pos: [3, DEEP + 0.5, -50], respawnSec: 25 },
  { kind: 'ammo', amount: 60, pos: [-12, DEEP + 0.5, 0.6], respawnSec: 20 },
  { kind: 'ammo', amount: 60, pos: [0, TRENCH + 0.5, -28.6], respawnSec: 20 },
  { kind: 'weapon', weapon: 'railgun', pos: [OAK[0] - 2, FORT + 0.7, OAK[1] + 0.5], respawnSec: 45 },
  { kind: 'weapon', weapon: 'rocket_launcher', pos: [SHED_B[0] + 1.8, 0.6, SHED_B[1]], respawnSec: 45 },
  { kind: 'weapon', weapon: 'shotgun', pos: [7, DEEP + 0.5, -9], respawnSec: 30 },
];

const chores = [
  { id: 'mow', name: 'Mow the lawn', verb: 'mowing', points: 3, secPerSpot: 1.2, spots: [[-22, 0, -17], [-30, 0, -24], [-29, 0, -31], [-19, 0, -30], [-19, 0, -38]] },
  { id: 'dig', name: 'Dig a hole', verb: 'digging', points: 2, secPerSpot: 9, spots: [[24, 0, -35]] },
  { id: 'weed', name: 'Weed the garden', verb: 'weeding', points: 2, secPerSpot: 2.5, spots: [[-28.5, 0, -13.3], [-30.5, 0, -9.9], [-26.5, 0, -9.9]] },
  { id: 'legos', name: 'Pick up the bricks', verb: 'picking up toy bricks', points: 2, secPerSpot: 1.8, spots: [[-15.8, F, -5.8], [-13, F, -6.2], [-9, F, -8], [-8.6, F, -6]] },
  { id: 'dishes', name: 'Wash the dishes', verb: 'washing dishes', points: 1, secPerSpot: 8, spots: [[5.4, F, -11.3]] },
  { id: 'homework', name: 'Do your homework', verb: 'doing homework', points: 1, secPerSpot: 8, spots: [[-1, F, -7]] },
  { id: 'laundry', name: 'Fold the laundry', verb: 'folding laundry', points: 1, secPerSpot: 8, spots: [[2, DEEP + 0.04, -10.9]] },
  { id: 'logs', name: 'Move the log pile', verb: 'hauling logs', points: 0, punishment: true, secPerSpot: 1.5, spots: [[-22.6, 0, -2.8], [-22, 0, 11], [-22.6, 0, -2.8], [-22, 0, 11]] },
];
const stashes = [
  { id: 'couch', name: 'Couch cushions', pos: [-3.2, F, -1.6] }, { id: 'toybox', name: 'Toy box', pos: [-16.1, F, -5.7] },
  { id: 'bunk', name: 'Under the bunk bed', pos: [-15.8, F, -8] }, { id: 'fridge', name: 'The fridge', pos: [1.2, F, -7.6] },
  { id: 'oven', name: 'The oven', pos: [2.5, F, -7.6] }, { id: 'dryer', name: 'The dryer', pos: [2.9, DEEP + 0.04, -11] },
  { id: 'furnace', name: 'Behind the furnace', pos: [-8, DEEP + 0.04, -8.9] }, { id: 'van', name: 'The van', pos: [21.8, 0, -7] },
  { id: 'fort', name: 'Tree fort crate', pos: [OAK[0] - 2.2, FORT + 0.2, OAK[1] - 1.5] }, { id: 'grill', name: 'The grill', pos: [1.9, 0.12, -19.3] },
];

const doc = {
  format: 'fragzone-map/1', schema: 1, id: 'old_yard', name: 'The Old Yard',
  author: 'tools/make-old-yard-map.mjs', license: 'CC0-1.0',
  gravity: -22, killZ: -25,
  bounds: { min: [EDGE.x0, -6, EDGE.z0], max: [EDGE.x1, 30, EDGE.z1] },
  environment: {
    sky: '#4f8fcf', horizon: '#d9e4e6', clouds: 0.55,
    fog: { color: '#cfdcdf', near: 70, far: 230 },
    ambient: { sky: '#cfe2f5', ground: '#6d6750', intensity: 1.5 },
    sun: { direction: [-0.55, -1, -0.5], color: '#ffe3b0', intensity: 3.1 },
  },
  materials: {
    grass: { color: '#6f9a45', surface: 'grass' }, dirt: { color: '#8a6642', surface: 'dirt' }, earth: { color: '#7a6047', surface: 'dirt', glow: 0.1 },
    concrete: { color: '#a5a49c', surface: 'concrete', glow: 0.08 }, asphalt: { color: '#55575a', surface: 'concrete' }, stone: { color: '#a5a197', surface: 'stone' },
    brick: { color: '#a5523a', surface: 'brick' }, plaster: { color: '#e4dcc8', surface: 'plaster', glow: 0.1 }, wallpaper: { color: '#b9cbd6', surface: 'wallpaper' },
    ceiling: { color: '#f0ede4', surface: 'plaster', glow: 0.3 }, boards: { color: '#a9794a', surface: 'planks' }, tiles: { color: '#d8d3c4', surface: 'tiles' },
    timber: { color: '#8a6340', surface: 'planks' }, crate: { color: '#9a7a4e', surface: 'planks' }, fence: { color: '#9b8462', surface: 'planks' },
    redwood: { color: '#a8483a', surface: 'siding' }, siding: { color: '#8fa3a8', surface: 'siding' }, roofing: { color: '#5a5f66', surface: 'shingle' },
    bark: { color: '#6b523c', surface: 'planks' }, hedge: { color: '#4f7a3c', surface: 'leaves' }, foliage: { color: '#6c9a48', surface: 'leaves' },
    evergreen: { color: '#3f7048', surface: 'leaves' }, magnolia: { color: '#e9b9c8', surface: 'leaves' }, blossom: { color: '#f3ece4', surface: 'leaves' },
    couch: { color: '#5f7a6b', surface: 'fabric' }, rug: { color: '#8c4a4a', surface: 'fabric' }, red: { color: '#c8452f', surface: 'fabric' },
    blue: { color: '#2f73b8', surface: 'fabric' }, yellow: { color: '#e0a526', surface: 'fabric' }, green: { color: '#3f7f59', surface: 'fabric' },
    cabinet: { color: '#b98a58', surface: 'planks' }, counter: { color: '#d9d6cf', surface: 'concrete' }, metal: { color: '#a9b0b5', surface: 'metal' },
    curtain: { color: '#6f6a86', surface: 'fabric' }, white: { color: '#f1f0ea' }, dark: { color: '#26292d' }, shutter: { color: '#1f2226', surface: 'siding' }, rope: { color: '#c9ad78' },
    van: { color: '#7f94a8', surface: 'metal' }, poolwall: { color: '#a9cfe0', surface: 'siding' }, water: { color: '#3fa4cf', glow: 0.25 },
    glass: { color: '#a9c8d6', opacity: 0.28 }, screen: { color: '#6fa8c9', glow: 0.7 }, bulb: { color: '#ffe2a0', glow: 1.6 },
    clip: { color: '#ff00ff', hidden: true },
  },
  driveway: [22, 1, -4], // where you hear Mom pull in
  brushes, decor, ladders, jumpPads, swings, spawns, pickups, chores, stashes, doors: [], fixtures: [],
  waypoints: { autoLink: { maxDistance: 8.2, maxStepUp: 0.6, requireLineOfSight: true, eyeHeight: 0.9, bodyRadius: 0.4 }, nodes: [], links: [] },
};

// Probe the open grass automatically; everywhere with a ceiling is by hand.
const arena = new Arena(doc);
const inside = (x, z) => x > W - 0.6 && x < E + 0.6 && z > KBACK - 1.4 && z < GZ + 0.5;
const probed = generateWaypoints(arena, { ...doc, jumpPads: [] }, { spacing: 5.5 }).nodes
  .filter((n) => Math.abs(n.pos[1]) < 0.2 && !inside(n.pos[0], n.pos[2]))
  .map((n, i) => ({ ...n, id: `g${i}`, tags: ['ground'] }));
doc.waypoints.nodes = [...probed, ...nodes];
doc.waypoints.links = links;

writeFileSync(out, `${JSON.stringify(doc)}\n`);
console.log(`${brushes.length} brushes, ${decor.length} decor, ${doc.waypoints.nodes.length} waypoints, ${links.length} links`);
