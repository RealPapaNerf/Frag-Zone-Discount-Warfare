import * as THREE from 'three';
import { buildDecor } from './decor.js';

/**
 * Mom, and the markers that say where to hide a gun and where to look busy.
 * Reads `snapshot.mom` and the map document; decides nothing.
 */
const LOOK = [
  ['#2f6f73', [['box', 0, 1.18, 0, 0.5, 0.62, 0.3], ['box', -0.32, 1.2, -0.06, 0.13, 0.56, 0.16], ['box', 0.32, 1.2, -0.06, 0.13, 0.56, 0.16]]],
  ['#d8b08c', [['sphere', 0, 1.66, 0, 0.3, 0.34, 0.3], ['box', -0.32, 0.86, -0.08, 0.1, 0.12, 0.12], ['box', 0.32, 0.86, -0.08, 0.1, 0.12, 0.12]]],
  ['#6b3f2a', [['sphere', 0, 1.74, 0.05, 0.38, 0.32, 0.36], ['sphere', 0, 1.82, 0.2, 0.2, 0.2, 0.2]]],
  ['#39435c', [['box', -0.13, 0.45, 0, 0.2, 0.86, 0.22], ['box', 0.13, 0.45, 0, 0.2, 0.86, 0.22]]],
  ['#efece2', [['box', -0.13, 0.05, -0.05, 0.2, 0.1, 0.34], ['box', 0.13, 0.05, -0.05, 0.2, 0.1, 0.34]]],
  // The groceries, which nobody has offered to carry.
  ['#c79a5e', [['box', -0.42, 0.6, -0.1, 0.32, 0.42, 0.24], ['box', 0.42, 0.6, -0.1, 0.32, 0.42, 0.24]]],
  ['#5c9a3c', [['cone', -0.46, 0.92, -0.1, 0.14, 0.3, 0.14], ['cone', 0.38, 0.9, -0.06, 0.12, 0.26, 0.12]]],
];
const COLOURS = { hide: '#4fc3f7', chore: '#8be36b', mine: '#ffd34d', log: '#ff8a4c' };

export class MomView {
  constructor(mapDoc) {
    this.doc = mapDoc;
    this.group = new THREE.Group();
    this.mom = new THREE.Group();
    this.owned = [];
    for (const [color, parts] of LOOK) {
      const geometry = buildDecor(parts.map(([shape, x, y, z, ...size]) => ({ shape, pos: [x, y, z], size })));
      const material = new THREE.MeshLambertMaterial({ color });
      this.owned.push(geometry, material);
      this.mom.add(new THREE.Mesh(geometry, material));
    }
    this.mom.visible = false;
    this.group.add(this.mom);

    const cone = new THREE.ConeGeometry(0.22, 0.45, 4).rotateX(Math.PI);
    this.owned.push(cone);
    this.materials = {};
    for (const [kind, color] of Object.entries(COLOURS)) {
      // Seen through walls on purpose: fifteen seconds is not long enough to
      // search a house.
      this.materials[kind] = new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.8, fog: false });
      this.owned.push(this.materials[kind]);
    }
    this.cone = cone;
    this.markers = [];
  }

  update(snapshot, localId, dt) {
    const mom = snapshot.mom;
    this.group.visible = !!mom;
    if (!mom) return;

    const here = !!mom.pos;
    if (here) {
      const p = this.mom.position;
      // She arrives rather than slides in from wherever she was last time.
      if (!this.mom.visible) p.set(mom.pos.x, mom.pos.y, mom.pos.z);
      const k = Math.min(1, dt * 12);
      p.x += (mom.pos.x - p.x) * k; p.y += (mom.pos.y - p.y) * k; p.z += (mom.pos.z - p.z) * k;
      const turn = Math.atan2(Math.sin(mom.yaw - this.mom.rotation.y), Math.cos(mom.yaw - this.mom.rotation.y));
      this.mom.rotation.y += turn * k;
      this.mom.rotation.z = Math.sin(snapshot.time * 9) * 0.035;
    }
    this.mom.visible = here;

    const wanted = markersFor(this.doc, snapshot, localId);
    while (this.markers.length < wanted.length) {
      const mesh = new THREE.Mesh(this.cone, this.materials.hide);
      mesh.renderOrder = 5;
      this.markers.push(mesh);
      this.group.add(mesh);
    }
    this.markers.forEach((mesh, i) => {
      const want = wanted[i];
      mesh.visible = !!want;
      if (!want) return;
      mesh.material = this.materials[want.kind];
      mesh.position.set(want.pos[0], want.pos[1] + 2 + Math.sin(snapshot.time * 3 + i) * 0.1, want.pos[2]);
      mesh.rotation.y = snapshot.time * 1.5;
    });
  }

  dispose() { for (const thing of this.owned) thing.dispose(); }
}

/** What this player could usefully walk to right now. The HUD uses it too. */
export function markersFor(doc, snapshot, localId) {
  const mom = snapshot.mom;
  const me = snapshot.actors.find((a) => a.id === localId);
  if (!mom || !me?.alive) return [];
  const chore = (id) => doc.chores.find((c) => c.id === id);
  const sentence = mom.grounded.find((g) => g.id === localId);
  if (sentence) {
    const logs = doc.chores.find((c) => c.punishment);
    return [{ kind: 'log', pos: logs.spots[sentence.spot], label: 'Stay here and haul logs' }];
  }
  const armed = !!me.weapon;
  if (mom.phase === 'scramble') {
    if (armed) return [];
    return mom.stashes.filter((s) => s.full).map((s) => {
      const stash = doc.stashes.find((d) => d.id === s.id);
      return { kind: 'hide', pos: stash.pos, label: `E: see what is in here (${stash.name})` };
    });
  }
  if (mom.phase !== 'warning' && mom.phase !== 'home') return [];
  const out = [];
  if (armed) {
    for (const s of mom.stashes) {
      if (s.full) continue;
      const stash = doc.stashes.find((d) => d.id === s.id);
      out.push({ kind: 'hide', pos: stash.pos, label: `E: hide your weapon (${stash.name})` });
    }
  }
  const mine = mom.chores.find((c) => c.by === localId);
  if (mine) out.push({ kind: 'mine', pos: chore(mine.id).spots[mine.spot], label: mine.done ? 'Done. Stay close and look busy' : chore(mine.id).name });
  else for (const c of mom.chores) if (!c.by) out.push({ kind: 'chore', pos: chore(c.id).spots[0], label: `E: ${chore(c.id).name}` });
  return out;
}
