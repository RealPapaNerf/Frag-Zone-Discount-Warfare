import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Decor: the parts of a map you can see and not bump into. Pitched roofs,
 * tree crowns, lamp shades, picture frames. Brushes have to stay axis-aligned
 * boxes because collision depends on it; decor does not collide, so it may be
 * round, tilted and small.
 *
 * `{shape, pos, size, rot?, material}` with `size` always the bounding box,
 * the same rule the weapon parts follow. Rot is degrees.
 *
 * Anything a player could mistake for cover should have a brush inside it.
 */
export const DECOR_SHAPES = ['box', 'cylinder', 'cone', 'sphere', 'gable'];

const RAD = Math.PI / 180;

function unit(shape) {
  switch (shape) {
    case 'cylinder': return new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
    case 'cone': return new THREE.ConeGeometry(0.5, 1, 10);
    case 'sphere': return new THREE.IcosahedronGeometry(0.5, 1);
    case 'gable': {
      // A roof prism, ridge along X.
      const s = new THREE.Shape([
        new THREE.Vector2(-0.5, -0.5), new THREE.Vector2(0.5, -0.5), new THREE.Vector2(0, 0.5),
      ]);
      return new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false })
        .translate(0, 0, -0.5).rotateY(Math.PI / 2);
    }
    default: return new THREE.BoxGeometry(1, 1, 1);
  }
}

/** Texture by position, picking the plane each face mostly lies in. */
function projectUvs(geometry, metres) {
  const p = geometry.attributes.position, n = geometry.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const u = ax > ay && ax > az ? p.getZ(i) : p.getX(i);
    const v = ay >= ax && ay >= az ? p.getZ(i) : p.getY(i);
    uv[i * 2] = u / metres;
    uv[i * 2 + 1] = v / metres;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/** One geometry for every piece sharing a material. */
export function buildDecor(items, metres = 2) {
  const pieces = items.map((item) => {
    const source = unit(item.shape);
    const g = source.index ? source.toNonIndexed() : source;
    g.scale(...item.size);
    projectUvs(g, metres);
    const [x, y, z] = item.rot ?? [0, 0, 0];
    g.applyMatrix4(new THREE.Matrix4().compose(
      new THREE.Vector3(...item.pos),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(x * RAD, y * RAD, z * RAD, 'YXZ')),
      new THREE.Vector3(1, 1, 1),
    ));
    return g;
  });
  const merged = mergeGeometries(pieces);
  for (const g of pieces) g.dispose();
  return merged;
}
