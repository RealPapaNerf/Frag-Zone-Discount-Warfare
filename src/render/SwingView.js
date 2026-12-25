import * as THREE from 'three';
import { FEET_BELOW_SEAT } from '../engine/sim/swings.js';
import { buildDecor } from './decor.js';

/**
 * The moving half of a swing: ropes and seat, hung from the pivot. With somebody
 * on it the angle comes from where they are drawn, so the seat never drifts away
 * from under them between snapshots.
 */
export class SwingView {
  constructor(mapDoc) {
    this.group = new THREE.Group();
    this.owned = [];
    this.swings = mapDoc.swings.map((def) => {
      const arm = new THREE.Group();
      arm.position.set(...def.pos);
      for (const name of new Set(def.parts.map((p) => p.material))) {
        const geometry = buildDecor(def.parts.filter((p) => p.material === name));
        const material = new THREE.MeshLambertMaterial({ color: mapDoc.materials[name]?.color ?? '#808080' });
        this.owned.push(geometry, material);
        arm.add(new THREE.Mesh(geometry, material));
      }
      this.group.add(arm);
      return { def, arm };
    });
  }

  /** @param {Map<string, object>} drawnAt where each actor was drawn this frame */
  update(snapshot, drawnAt, dt) {
    this.swings.forEach(({ def, arm }, i) => {
      const state = snapshot.swings?.[i];
      if (!state) return;
      const rider = drawnAt.get(state.by);
      if (rider) {
        arm.rotation.z = Math.atan2(rider.x - def.pos[0], def.pos[1] - rider.y - FEET_BELOW_SEAT);
      } else {
        arm.rotation.z += (state.angle - arm.rotation.z) * Math.min(1, dt * 15);
      }
    });
  }

  dispose() { for (const thing of this.owned) thing.dispose(); }
}
