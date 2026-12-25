import * as THREE from 'three';

/**
 * Surface textures, painted on a canvas at load. No downloads and no licences:
 * every brick here is drawn by this file.
 *
 * Each painter fills a tile that repeats every `metres` of world, in light
 * neutral tones, because the material's own colour multiplies it. That keeps
 * one plaster texture good for every plaster colour in every map.
 *
 * A map material picks one with `surface`. Without it the material's name is
 * tried, so maps written before surfaces existed get dressed for free.
 */
const SIZE = 256;

/** Small deterministic generator: the same map looks the same every load. */
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const grey = (v, a = 1) => {
  const n = Math.max(0, Math.min(255, Math.round(v)));
  return `rgba(${n},${n},${n},${a})`;
};

function speckle(ctx, rnd, count, lo, hi, alpha, max = 2) {
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = grey(lo + rnd() * (hi - lo), alpha);
    const r = 1 + rnd() * max;
    ctx.fillRect(rnd() * SIZE, rnd() * SIZE, r, r);
  }
}

/** Soft blotches, drawn at every wrapped position so the tile has no seam. */
function stains(ctx, rnd, count, lo, hi, alpha, radius = 60) {
  for (let i = 0; i < count; i++) {
    const x = rnd() * SIZE, y = rnd() * SIZE, r = radius * (0.4 + rnd() * 0.6);
    const v = lo + rnd() * (hi - lo);
    for (const dx of [-SIZE, 0, SIZE]) for (const dy of [-SIZE, 0, SIZE]) {
      if (x + dx < -r || x + dx > SIZE + r || y + dy < -r || y + dy > SIZE + r) continue;
      const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      g.addColorStop(0, grey(v, alpha));
      g.addColorStop(1, grey(v, 0));
      ctx.fillStyle = g;
      ctx.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
    }
  }
}

const fill = (ctx, v) => { ctx.fillStyle = grey(v); ctx.fillRect(0, 0, SIZE, SIZE); };

function courses(ctx, rnd, { rows, cols, gap, base, spread, mortar }) {
  fill(ctx, mortar);
  const h = SIZE / rows, w = SIZE / cols;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * w + (r % 2 ? w / 2 : 0);
      ctx.fillStyle = grey(base + (rnd() - 0.5) * spread);
      for (const wrap of [0, -SIZE]) {
        ctx.fillRect(x + wrap + gap / 2, r * h + gap / 2, w - gap, h - gap);
      }
    }
  }
}

function boards(ctx, rnd, { count, base, spread }) {
  const w = SIZE / count;
  for (let i = 0; i < count; i++) {
    const v = base + (rnd() - 0.5) * spread;
    ctx.fillStyle = grey(v);
    ctx.fillRect(0, i * w, SIZE, w);
    for (let g = 0; g < 9; g++) {
      ctx.fillStyle = grey(v - 25 - rnd() * 25, 0.35);
      ctx.fillRect(0, i * w + rnd() * w, SIZE, 1);
    }
    ctx.fillStyle = grey(60, 0.85);
    ctx.fillRect(0, i * w, SIZE, 2);
    ctx.fillRect(rnd() * SIZE, i * w, 2, w);
  }
}

const SURFACES = {
  plaster: { metres: 4, bump: 0.6, paint(ctx, r) {
    fill(ctx, 226); stains(ctx, r, 14, 165, 250, 0.3); speckle(ctx, r, 1400, 180, 255, 0.35);
  } },
  brick: { metres: 2, bump: 2, paint(ctx, r) {
    courses(ctx, r, { rows: 16, cols: 6, gap: 4, base: 208, spread: 70, mortar: 160 });
    stains(ctx, r, 8, 80, 160, 0.2); speckle(ctx, r, 900, 120, 240, 0.3);
  } },
  stone: { metres: 3, bump: 2, paint(ctx, r) {
    courses(ctx, r, { rows: 6, cols: 4, gap: 6, base: 205, spread: 55, mortar: 125 });
    stains(ctx, r, 12, 100, 235, 0.22); speckle(ctx, r, 1800, 120, 245, 0.35);
  } },
  cobble: { metres: 2.5, bump: 3, paint(ctx, r) {
    courses(ctx, r, { rows: 12, cols: 10, gap: 5, base: 195, spread: 80, mortar: 105 });
    stains(ctx, r, 10, 80, 180, 0.22); speckle(ctx, r, 900, 100, 230, 0.3);
  } },
  concrete: { metres: 4, bump: 0.8, paint(ctx, r) {
    fill(ctx, 212); stains(ctx, r, 18, 145, 240, 0.28); speckle(ctx, r, 2400, 140, 245, 0.35);
    ctx.fillStyle = grey(110, 0.55); ctx.fillRect(0, 0, SIZE, 2); ctx.fillRect(0, 0, 2, SIZE);
  } },
  planks: { metres: 2, bump: 1.4, paint(ctx, r) { boards(ctx, r, { count: 8, base: 212, spread: 50 }); } },
  siding: { metres: 2, bump: 2.2, paint(ctx, r) {
    for (let i = 0; i < 10; i++) {
      const y = i * SIZE / 10, h = SIZE / 10;
      const g = ctx.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, grey(250)); g.addColorStop(0.85, grey(222)); g.addColorStop(1, grey(130));
      ctx.fillStyle = g; ctx.fillRect(0, y, SIZE, h + 1);
    }
    speckle(ctx, r, 300, 190, 255, 0.3);
  } },
  shingle: { metres: 2, bump: 2, paint(ctx, r) {
    courses(ctx, r, { rows: 10, cols: 8, gap: 3, base: 200, spread: 75, mortar: 95 });
    speckle(ctx, r, 2200, 110, 245, 0.4);
  } },
  grass: { metres: 4, bump: 1.6, paint(ctx, r) {
    fill(ctx, 192); stains(ctx, r, 26, 130, 240, 0.35, 45);
    for (let i = 0; i < 4200; i++) {
      ctx.fillStyle = grey(120 + r() * 130, 0.5);
      ctx.fillRect(r() * SIZE, r() * SIZE, 1, 2 + r() * 5);
    }
  } },
  dirt: { metres: 4, bump: 1.8, paint(ctx, r) {
    fill(ctx, 198); stains(ctx, r, 24, 120, 235, 0.35, 50); speckle(ctx, r, 3200, 95, 245, 0.45, 3);
  } },
  leaves: { metres: 2, bump: 2.6, paint(ctx, r) {
    fill(ctx, 125);
    for (let i = 0; i < 2600; i++) {
      ctx.fillStyle = grey(95 + r() * 160, 0.75);
      ctx.beginPath();
      ctx.ellipse(r() * SIZE, r() * SIZE, 2 + r() * 4, 1.5 + r() * 2, r() * 3.14, 0, 6.3);
      ctx.fill();
    }
  } },
  tiles: { metres: 1.2, bump: 1, paint(ctx, r) {
    fill(ctx, 150);
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
      ctx.fillStyle = grey((x + y) % 2 ? 248 : 212 + r() * 12);
      ctx.fillRect(x * 64 + 2, y * 64 + 2, 60, 60);
    }
  } },
  fabric: { metres: 1, bump: 0.8, paint(ctx, r) {
    fill(ctx, 220);
    for (let i = 0; i < SIZE; i += 4) {
      ctx.fillStyle = grey(180, 0.4); ctx.fillRect(i, 0, 1, SIZE); ctx.fillRect(0, i, SIZE, 1);
    }
    speckle(ctx, r, 1200, 170, 255, 0.4);
  } },
  wallpaper: { metres: 1.2, bump: 0, paint(ctx, r) {
    fill(ctx, 238);
    for (let i = 0; i < 8; i += 2) { ctx.fillStyle = grey(218); ctx.fillRect(i * 32, 0, 32, SIZE); }
    stains(ctx, r, 6, 200, 250, 0.2);
  } },
  metal: { metres: 2, bump: 0.8, paint(ctx, r) {
    fill(ctx, 215);
    for (let i = 0; i < 260; i++) {
      ctx.fillStyle = grey(170 + r() * 80, 0.35); ctx.fillRect(0, r() * SIZE, SIZE, 1);
    }
    stains(ctx, r, 7, 110, 190, 0.22);
  } },
  plain: { metres: 2, bump: 0, paint(ctx, r) { fill(ctx, 240); speckle(ctx, r, 500, 215, 255, 0.4); } },
};

/** What the material names in maps older than `surface` ought to be made of. */
const BY_NAME = {
  floor: 'concrete', wall: 'concrete', deck: 'planks', stair: 'stone', tower: 'stone',
  trim: 'metal', crate: 'planks', brick: 'brick', roof: 'shingle', hedge: 'leaves', door: 'planks',
};

export const SURFACE_NAMES = Object.keys(SURFACES);

export function surfaceFor(name, def = {}) {
  if (SURFACES[def.surface]) return def.surface;
  return BY_NAME[name] ?? 'plain';
}

export const surfaceMetres = (surface) => SURFACES[surface]?.metres ?? 2;

/** One arena's textures. Shared between materials, freed with the arena. */
export class SurfaceSet {
  constructor({ anisotropy = 4, bump = true } = {}) {
    this.anisotropy = anisotropy;
    this.bump = bump;
    this.cache = new Map();
    this.materials = [];
  }

  texture(surface) {
    if (this.cache.has(surface)) return this.cache.get(surface);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    SURFACES[surface].paint(canvas.getContext('2d'), random(surface.length * 7919 + surface.charCodeAt(0)));
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = this.anisotropy;
    texture.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(surface, texture);
    return texture;
  }

  material(name, def = { color: '#808080' }) {
    const surface = surfaceFor(name, def);
    const map = this.texture(surface);
    const glow = def.glow ?? 0;
    const material = new THREE.MeshLambertMaterial({ color: new THREE.Color(def.color), map });
    if (this.bump && SURFACES[surface].bump) {
      material.bumpMap = map;
      material.bumpScale = SURFACES[surface].bump;
    }
    if (glow) {
      material.emissive = new THREE.Color(def.color);
      material.emissiveIntensity = glow;
    }
    if (def.opacity < 1) {
      material.transparent = true;
      material.opacity = def.opacity;
      material.depthWrite = false;
    }
    this.materials.push(material);
    return material;
  }

  dispose() {
    for (const m of this.materials) m.dispose();
    for (const t of this.cache.values()) t.dispose();
  }
}
