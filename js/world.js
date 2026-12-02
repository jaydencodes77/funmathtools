// Procedural city of Port Solace: road grid, districts, buildings, landmarks,
// collision boxes, ground height (ramps, beach, pier) and traffic lights.
import * as THREE from './vendor/three.module.min.js';
import { G } from './state.js';
import { mulberry32, rayAABB, clamp } from './util.js';
import * as TX from './textures.js';

export const N = 9;            // blocks per side
export const P = 80;           // grid pitch (block + road)
export const R = 14;           // road width
export const SW = 3;           // sidewalk width
export const HALF = (N * P) / 2; // 360
export const LANE = 3.5;       // lane offset from road center
export const BEACH_START = HALF + R / 2;
export const SHORE = 440;      // sand slopes into water after this
export const WATER_Y = -0.6;
export const BOUND = 540;      // playable land boundary (W, N, S)
export const EAST_BOUND = 760;

export const roadC = (i) => -HALF + i * P;

// Merges many boxes into a few big meshes (one per material) for speed.
class Builder {
  constructor() { this.bufs = {}; }
  buf(key) {
    if (!this.bufs[key]) this.bufs[key] = { p: [], n: [], uv: [], idx: [] };
    return this.bufs[key];
  }
  quad(key, a, b, c, d, n, uva, uvb, uvc, uvd) {
    const B = this.buf(key);
    const base = B.p.length / 3;
    B.p.push(...a, ...b, ...c, ...d);
    for (let i = 0; i < 4; i++) B.n.push(...n);
    B.uv.push(...uva, ...uvb, ...uvc, ...uvd);
    B.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  // Box from x0..x1, y0..y1, z0..z1. su/sv = metres per texture tile.
  box(key, roofKey, x0, y0, z0, x1, y1, z1, su = 14, sv = 14, uOff = 0, sides = true) {
    const w = x1 - x0, h = y1 - y0, d = z1 - z0;
    const hv = h / sv, vo = (y0 / sv);
    if (sides) {
      const ud = d / su, uw = w / su;
      this.quad(key, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0],
        [uOff, vo], [uOff + ud, vo], [uOff + ud, vo + hv], [uOff, vo + hv]);
      this.quad(key, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0],
        [uOff, vo], [uOff + ud, vo], [uOff + ud, vo + hv], [uOff, vo + hv]);
      this.quad(key, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1],
        [uOff, vo], [uOff + uw, vo], [uOff + uw, vo + hv], [uOff, vo + hv]);
      this.quad(key, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1],
        [uOff, vo], [uOff + uw, vo], [uOff + uw, vo + hv], [uOff, vo + hv]);
    }
    if (roofKey) {
      const rs = roofKey === key ? su : 8;
      this.quad(roofKey, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0],
        [x0 / rs, z1 / rs], [x1 / rs, z1 / rs], [x1 / rs, z0 / rs], [x0 / rs, z0 / rs]);
    }
  }
  flat(key, x0, z0, x1, z1, y, s = 8, uvFn = null) {
    const uvs = uvFn ? uvFn() : [[x0 / s, z1 / s], [x1 / s, z1 / s], [x1 / s, z0 / s], [x0 / s, z0 / s]];
    this.quad(key, [x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0], ...uvs);
  }
  // Four-sided pyramid roof.
  pyramid(key, x0, y0, z0, x1, z1, h) {
    const B = this.buf(key);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, top = [cx, y0 + h, cz];
    const corners = [[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]];
    for (let i = 0; i < 4; i++) {
      const a = corners[i], b = corners[(i + 1) % 4];
      const v1 = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const v2 = new THREE.Vector3(top[0] - a[0], top[1] - a[1], top[2] - a[2]);
      const n = v1.cross(v2).normalize();
      const base = B.p.length / 3;
      B.p.push(...a, ...b, ...top);
      B.n.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z);
      B.uv.push(0, 0, 1, 0, 0.5, 1);
      B.idx.push(base, base + 1, base + 2);
    }
  }
  build(materials, group, shadows = true) {
    for (const key in this.bufs) {
      const B = this.bufs[key];
      if (!B.p.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(B.p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(B.n, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(B.uv, 2));
      g.setIndex(B.idx);
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, materials[key]);
      m.castShadow = shadows && !key.startsWith('flat');
      m.receiveShadow = true;
      m.matrixAutoUpdate = false; m.updateMatrix();
      group.add(m);
    }
  }
}

const BUILDING_STYLES = {
  glassBlue: { base: '#2c3e50', win: '#5d8fb8', cols: 4, rows: 6, glass: true, lit: 0.45 },
  glassTeal: { base: '#1f4d4a', win: '#4fa3a0', cols: 4, rows: 6, glass: true, lit: 0.4 },
  glassDark: { base: '#1b1e24', win: '#3a4656', cols: 5, rows: 6, glass: true, lit: 0.5 },
  glassGold: { base: '#3d3320', win: '#b8955a', cols: 4, rows: 6, glass: true, lit: 0.4 },
  concrete: { base: '#b5ab98', win: '#2e3b4a', cols: 4, rows: 4, lit: 0.35 },
  office: { base: '#d8d6cf', win: '#3c5670', cols: 4, rows: 4, lit: 0.4 },
  brick: { base: '#8a4a36', win: '#2a3440', cols: 4, rows: 4, lit: 0.3 },
  brickDark: { base: '#5a3328', win: '#26303a', cols: 4, rows: 4, lit: 0.3 },
  stucco: { base: '#e3cfa8', win: '#3b4d5e', cols: 3, rows: 3, lit: 0.35 },
  pastelPink: { base: '#e7b7b0', win: '#3b4d5e', cols: 3, rows: 2, lit: 0.4 },
  pastelBlue: { base: '#a9c6d8', win: '#2f3f4e', cols: 3, rows: 2, lit: 0.4 },
  pastelGreen: { base: '#b9d3a9', win: '#2f3f4e', cols: 3, rows: 2, lit: 0.4 },
  cream: { base: '#efe6cf', win: '#2f3f4e', cols: 3, rows: 2, lit: 0.4 },
  warehouse: { base: '#7d8288', win: '#3c4146', cols: 6, rows: 2, lit: 0.12 },
  hotel: { base: '#f2efe6', win: '#4b7aa0', cols: 4, rows: 5, lit: 0.5 },
};

export class World {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.colliders = [];
    this.grid = new Map();
    this.cell = 32;
    this.stamp = 0;
    this.ramps = [];
    this.blocks = [];
    this.special = {};
    this.trees = [];
    this.pickupSpots = [];
    this.relicSpots = [];
    this.parkingSpots = [];
    this.buildingMats = [];
    this.rng = mulberry32(1337);
    this.lightPhaseTime = 0;
    this.build();
  }

  // ---------- collision grid ----------
  addCollider(minX, maxX, minZ, maxZ, h = 50, tag = null) {
    const c = { minX, maxX, minZ, maxZ, h, tag, s: 0 };
    this.colliders.push(c);
    const s = this.cell;
    for (let ix = Math.floor(minX / s); ix <= Math.floor(maxX / s); ix++) {
      for (let iz = Math.floor(minZ / s); iz <= Math.floor(maxZ / s); iz++) {
        const k = ix * 10007 + iz;
        let arr = this.grid.get(k);
        if (!arr) { arr = []; this.grid.set(k, arr); }
        arr.push(c);
      }
    }
    return c;
  }

  query(minX, maxX, minZ, maxZ, out) {
    out.length = 0;
    const s = this.cell;
    const st = ++this.stamp;
    for (let ix = Math.floor(minX / s); ix <= Math.floor(maxX / s); ix++) {
      for (let iz = Math.floor(minZ / s); iz <= Math.floor(maxZ / s); iz++) {
        const arr = this.grid.get(ix * 10007 + iz);
        if (!arr) continue;
        for (const c of arr) {
          if (c.s === st) continue;
          c.s = st;
          if (c.maxX < minX || c.minX > maxX || c.maxZ < minZ || c.minZ > maxZ) continue;
          out.push(c);
        }
      }
    }
    return out;
  }

  // Push a circle (x,z,r) out of every box. Returns {x,z,nx,nz,depth,hit}.
  collideCircle(x, z, r, y = 0) {
    const res = this._res || (this._res = { x: 0, z: 0, nx: 0, nz: 0, depth: 0, hit: false });
    res.hit = false; res.depth = 0; res.nx = 0; res.nz = 0;
    const list = this.query(x - r, x + r, z - r, z + r, this._q || (this._q = []));
    for (let iter = 0; iter < 2; iter++) {
      for (const c of list) {
        if (y > c.h - 0.3) continue; // standing on top / flying over
        const cx = clamp(x, c.minX, c.maxX), cz = clamp(z, c.minZ, c.maxZ);
        let dx = x - cx, dz = z - cz;
        let d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        let nx, nz, depth;
        if (d2 < 1e-8) { // centre inside box: push out along shallowest axis
          const l = x - c.minX, rr = c.maxX - x, t = z - c.minZ, b = c.maxZ - z;
          const m = Math.min(l, rr, t, b);
          if (m === l) { nx = -1; nz = 0; depth = l + r; }
          else if (m === rr) { nx = 1; nz = 0; depth = rr + r; }
          else if (m === t) { nx = 0; nz = -1; depth = t + r; }
          else { nx = 0; nz = 1; depth = b + r; }
        } else {
          const d = Math.sqrt(d2);
          nx = dx / d; nz = dz / d; depth = r - d;
        }
        x += nx * depth; z += nz * depth;
        if (depth > res.depth) { res.depth = depth; res.nx = nx; res.nz = nz; }
        res.hit = true;
      }
    }
    res.x = x; res.z = z;
    return res;
  }

  // 2D line of sight vs tall boxes.
  lineOfSight(ax, az, bx, bz, minH = 2.5) {
    const list = this.query(Math.min(ax, bx), Math.max(ax, bx), Math.min(az, bz), Math.max(az, bz), this._q2 || (this._q2 = []));
    const dx = bx - ax, dz = bz - az;
    for (const c of list) {
      if (c.h < minH) continue;
      const t = rayAABB(ax, 1, az, dx, 0, dz, c.minX, 0, c.minZ, c.maxX, c.h, c.maxZ);
      if (t >= 0 && t <= 1) return false;
    }
    return true;
  }

  // 3D ray vs boxes + ground. dir must be normalized. Returns distance.
  raycast(ox, oy, oz, dx, dy, dz, maxT) {
    let best = maxT;
    if (dy < -1e-4) {
      const tg = (oy - 0) / -dy;
      if (tg < best) best = tg;
    }
    const ex = ox + dx * best, ez = oz + dz * best;
    const list = this.query(Math.min(ox, ex), Math.max(ox, ex), Math.min(oz, ez), Math.max(oz, ez), this._q3 || (this._q3 = []));
    for (const c of list) {
      const t = rayAABB(ox, oy, oz, dx, dy, dz, c.minX, -1, c.minZ, c.maxX, c.h, c.maxZ);
      if (t >= 0 && t < best) best = t;
    }
    return best;
  }

  // ---------- ground ----------
  baseHeight(x) {
    if (x < SHORE) return 0;
    return Math.max(-7, -(x - SHORE) * 0.12);
  }
  groundHeight(x, z) {
    let h = this.baseHeight(x);
    for (const r of this.ramps) {
      const lx = x - r.x, lz = z - r.z;
      let along, across;
      if (r.axis === 'x') { along = lx * r.sign; across = lz; } else { along = lz * r.sign; across = lx; }
      if (Math.abs(across) <= r.w / 2 && along >= -r.len / 2 && along <= r.len / 2) {
        const t = (along + r.len / 2) / r.len;
        h = Math.max(h, t * r.h);
      }
    }
    const p = this.pier;
    if (p && z > p.z0 && z < p.z1 && x > p.x0 - 14 && x < p.x1) {
      const ph = x < p.x0 ? ((x - (p.x0 - 14)) / 14) * p.h : p.h;
      h = Math.max(h, ph);
    }
    return h;
  }
  isWater(x, z) { return this.groundHeight(x, z) < WATER_Y - 0.9; }

  // ---------- road graph helpers ----------
  nodePos(i, j) { return { x: roadC(i), z: roadC(j) }; }
  nearestNode(x, z) {
    return {
      i: clamp(Math.round((x + HALF) / P), 0, N),
      j: clamp(Math.round((z + HALF) / P), 0, N),
    };
  }
  validNode(i, j) { return i >= 0 && i <= N && j >= 0 && j <= N; }
  blockAt(x, z) {
    const bi = Math.floor((x + HALF) / P), bj = Math.floor((z + HALF) / P);
    if (bi < 0 || bi >= N || bj < 0 || bj >= N) return null;
    return this.blocks[bi * N + bj];
  }
  onRoad(x, z) {
    if (Math.abs(x) > HALF + R / 2 || Math.abs(z) > HALF + R / 2) return false;
    const fx = ((x + HALF) % P + P) % P, fz = ((z + HALF) % P + P) % P;
    return fx < R / 2 || fx > P - R / 2 || fz < R / 2 || fz > P - R / 2;
  }
  districtAt(x, z) {
    if (x > SHORE + 10) return 'Solace Bay';
    if (x > BEACH_START) return 'Sandline Beach';
    const b = this.blockAt(x, z);
    if (!b) return Math.abs(x) > HALF + 8 || Math.abs(z) > HALF + 8 ? 'Dustwater Outskirts' : (this._lastDistrict || 'Port Solace');
    this._lastDistrict = b.district;
    return b.district;
  }

  // Traffic lights: phase 0 = east-west green, 2 = north-south green.
  lightState(axis) {
    const cyc = 26, t = this.lightPhaseTime % cyc;
    // 0-11 EW green, 11-13 EW yellow, 13-24 NS green, 24-26 NS yellow
    if (axis === 'x') return t < 11 ? 'green' : t < 13 ? 'yellow' : 'red';
    return t >= 13 && t < 24 ? 'green' : t >= 24 ? 'yellow' : 'red';
  }

  // ---------- generation ----------
  districtFor(bi, bj) {
    const c = (N - 1) / 2;
    const d = Math.max(Math.abs(bi - c), Math.abs(bj - c));
    if (bi === N - 1) return 'Sandline';
    if (d <= 1) return 'Downtown';
    if (bi <= 2 && bj >= 6) return 'Ironworks';
    if (bj <= 1 || bi <= 1) return 'Oak Hollow';
    if (d <= 2) return 'Midtown';
    return 'Harbor Flats';
  }

  build() {
    const rng = this.rng;
    const B = new Builder();
    const mats = {};
    const tex = {};
    for (const k in BUILDING_STYLES) {
      tex[k] = TX.buildingTexture(BUILDING_STYLES[k], rng);
      const glass = BUILDING_STYLES[k].glass;
      const m = glass
        ? new THREE.MeshPhongMaterial({ map: tex[k].map, emissiveMap: tex[k].emissiveMap, emissive: 0xffffff, emissiveIntensity: 0, shininess: 60, specular: 0x556677 })
        : new THREE.MeshLambertMaterial({ map: tex[k].map, emissiveMap: tex[k].emissiveMap, emissive: 0xffffff, emissiveIntensity: 0 });
      mats[k] = m;
      this.buildingMats.push(m);
    }
    const concreteTex = TX.tileTexture('#9c9a94', 'rgba(0,0,0,0.12)', 128, 2, 4000);
    const sidewalkTex = TX.tileTexture('#b9b6ad', 'rgba(60,60,60,0.35)', 128, 4, 3000);
    const grassTex = TX.grassTexture();
    const sandTex = TX.sandTexture();
    const roadTex = TX.roadTexture();
    const interTex = TX.intersectionTexture();
    mats.roof = new THREE.MeshLambertMaterial({ map: concreteTex, color: 0x77777a });
    mats.roofRed = new THREE.MeshLambertMaterial({ color: 0x8e3b2e });
    mats.roofGray = new THREE.MeshLambertMaterial({ color: 0x4d5560 });
    mats.roofBrown = new THREE.MeshLambertMaterial({ color: 0x6b4a33 });
    mats.flatConcrete = new THREE.MeshLambertMaterial({ map: concreteTex });
    mats.flatSidewalk = new THREE.MeshLambertMaterial({ map: sidewalkTex });
    mats.flatGrass = new THREE.MeshLambertMaterial({ map: grassTex });
    mats.flatRoad = new THREE.MeshLambertMaterial({ map: roadTex });
    mats.flatInter = new THREE.MeshLambertMaterial({ map: interTex });
    mats.flatSand = new THREE.MeshLambertMaterial({ map: sandTex });
    mats.curb = new THREE.MeshLambertMaterial({ color: 0x8f8c85 });
    mats.metal = new THREE.MeshLambertMaterial({ color: 0x6d737a });
    mats.wood = new THREE.MeshLambertMaterial({ color: 0x7a5a3a, map: TX.tileTexture('#7a5a3a', 'rgba(0,0,0,0.35)', 64, 8, 800) });
    mats.container1 = new THREE.MeshLambertMaterial({ color: 0xb33a2c });
    mats.container2 = new THREE.MeshLambertMaterial({ color: 0x2c6cb3 });
    mats.container3 = new THREE.MeshLambertMaterial({ color: 0x2f8f4e });
    mats.container4 = new THREE.MeshLambertMaterial({ color: 0xd99a2b });
    this.mats = mats;

    // --- roads & intersections ---
    for (let j = 0; j <= N; j++) {
      const zc = roadC(j);
      for (let i = 0; i < N; i++) {
        const x0 = roadC(i) + R / 2, x1 = roadC(i + 1) - R / 2, L = (x1 - x0) / R;
        B.flat('flatRoad', x0, zc - R / 2, x1, zc + R / 2, 0.02, 0, () => [[1, 0], [1, L], [0, L], [0, 0]]);
      }
    }
    for (let i = 0; i <= N; i++) {
      const xc = roadC(i);
      for (let j = 0; j < N; j++) {
        const z0 = roadC(j) + R / 2, z1 = roadC(j + 1) - R / 2, L = (z1 - z0) / R;
        B.flat('flatRoad', xc - R / 2, z0, xc + R / 2, z1, 0.02, 0, () => [[0, L], [1, L], [1, 0], [0, 0]]);
      }
    }
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
      const x = roadC(i), z = roadC(j);
      B.flat('flatInter', x - R / 2, z - R / 2, x + R / 2, z + R / 2, 0.025, 0, () => [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }

    // --- special blocks ---
    const specials = {
      '4,4': 'tower', '4,3': 'bank', '5,2': 'police', '3,6': 'hospital', '1,3': 'spray',
      '6,5': 'ammo', '2,7': 'safehouse', '2,2': 'park', '6,7': 'park', '5,5': 'plaza',
    };
    const parkNames = { '2,2': 'Kessler Park', '6,7': 'Greenway Park' };

    for (let bi = 0; bi < N; bi++) {
      for (let bj = 0; bj < N; bj++) {
        const x0 = roadC(bi) + R / 2, x1 = roadC(bi + 1) - R / 2;
        const z0 = roadC(bj) + R / 2, z1 = roadC(bj + 1) - R / 2;
        const key = bi + ',' + bj;
        const sp = specials[key];
        let district = this.districtFor(bi, bj);
        if (sp === 'park') district = parkNames[key];
        const block = { bi, bj, x0, x1, z0, z1, district, special: sp || null };
        this.blocks[bi * N + bj] = block;

        // sidewalks (raised ring)
        const sh = 0.15;
        B.box('curb', 'flatSidewalk', x0, 0, z0, x1, sh, z0 + SW, 3, 3);
        B.box('curb', 'flatSidewalk', x0, 0, z1 - SW, x1, sh, z1, 3, 3);
        B.box('curb', 'flatSidewalk', x0, 0, z0 + SW, x0 + SW, sh, z1 - SW, 3, 3);
        B.box('curb', 'flatSidewalk', x1 - SW, 0, z0 + SW, x1, sh, z1 - SW, 3, 3);
        const lx0 = x0 + SW, lx1 = x1 - SW, lz0 = z0 + SW, lz1 = z1 - SW;
        const lotGrass = sp === 'park' || district === 'Oak Hollow' || sp === 'safehouse';
        B.flat(lotGrass ? 'flatGrass' : 'flatConcrete', lx0, lz0, lx1, lz1, 0.1, lotGrass ? 10 : 8);

        if (sp) this.buildSpecial(B, sp, block, lx0, lx1, lz0, lz1);
        else this.buildLot(B, district, lx0, lx1, lz0, lz1, block);
      }
    }

    this.buildOutskirts(B);
    B.build(mats, this.group);
    this.buildGroundAndWater(grassTex, sandTex);
    this.buildPier();
    this.buildTrees();
    this.buildStreetFurniture();
    this.buildRamps();
    this.buildMountains();
    // world boundary walls
    this.addCollider(-BOUND - 20, -BOUND, -BOUND - 20, BOUND + 20, 999, 'wall');
    this.addCollider(-BOUND, EAST_BOUND, -BOUND - 20, -BOUND, 999, 'wall');
    this.addCollider(-BOUND, EAST_BOUND, BOUND, BOUND + 20, 999, 'wall');
    this.addCollider(EAST_BOUND, EAST_BOUND + 20, -BOUND, BOUND, 999, 'wall');
  }

  addBuilding(B, style, x0, z0, x1, z1, h, roof = 'roof', extras = true) {
    const st = BUILDING_STYLES[style];
    const su = st.cols * 3.5, sv = st.rows * 3.5;
    B.box(style, roof, x0, 0, z0, x1, h, z1, su, sv, Math.floor(this.rng() * 4) / st.cols);
    this.addCollider(x0, x1, z0, z1, h);
    if (extras && roof === 'roof' && h > 12) {
      const rng = this.rng;
      const n = 1 + Math.floor(rng() * 3);
      for (let i = 0; i < n; i++) {
        const w = 2 + rng() * 3, d = 2 + rng() * 3;
        const cx = x0 + 2 + rng() * Math.max(0.1, x1 - x0 - 4 - w), cz = z0 + 2 + rng() * Math.max(0.1, z1 - z0 - 4 - d);
        B.box('roofGray', 'roofGray', cx, h, cz, cx + w, h + 1.2 + rng() * 1.5, cz + d, 4, 4);
      }
      // parapet
      const p = 0.4;
      B.box(style, 'roof', x0, h, z0, x1, h + 0.9, z0 + p, su, sv);
      B.box(style, 'roof', x0, h, z1 - p, x1, h + 0.9, z1, su, sv);
      B.box(style, 'roof', x0, h, z0, x0 + p, h + 0.9, z1, su, sv);
      B.box(style, 'roof', x1 - p, h, z0, x1, h + 0.9, z1, su, sv);
    }
  }

  buildLot(B, district, x0, x1, z0, z1, block) {
    const rng = this.rng;
    const W = x1 - x0, D = z1 - z0;
    if (district === 'Downtown') {
      const styles = ['glassBlue', 'glassTeal', 'glassDark', 'glassGold', 'office'];
      const split = rng() < 0.5;
      const parts = split ? [[x0, z0, x0 + W / 2 - 2, z1], [x0 + W / 2 + 2, z0, x1, z1]] : [[x0 + 4, z0 + 4, x1 - 4, z1 - 4]];
      for (const [a, b, c, d] of parts) {
        const st = styles[Math.floor(rng() * styles.length)];
        const h = 55 + rng() * 95;
        this.addBuilding(B, st, a, b, c, d, h * 0.62, 'roof', false);
        // setback tower on top
        const ix = (c - a) * 0.15, iz = (d - b) * 0.15;
        B.box(st, 'roof', a + ix, h * 0.62, b + iz, c - ix, h, d - iz, BUILDING_STYLES[st].cols * 3.5, BUILDING_STYLES[st].rows * 3.5);
        if (rng() < 0.4) B.box('metal', 'metal', (a + c) / 2 - 0.3, h, (b + d) / 2 - 0.3, (a + c) / 2 + 0.3, h + 12, (b + d) / 2 + 0.3, 4, 4);
      }
    } else if (district === 'Midtown' || district === 'Harbor Flats' || district === 'Sandline') {
      const styles = district === 'Sandline' ? ['hotel', 'stucco', 'cream', 'pastelBlue']
        : district === 'Midtown' ? ['concrete', 'office', 'brick', 'glassBlue', 'stucco']
        : ['brick', 'brickDark', 'concrete', 'stucco'];
      const hmin = district === 'Midtown' ? 18 : district === 'Sandline' ? 14 : 9;
      const hmax = district === 'Midtown' ? 48 : district === 'Sandline' ? 36 : 24;
      const g = 2.5;
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        if (rng() < 0.12) { // small parking lot
          this.parkingSpots.push({ x: x0 + W * (i + 0.5) / 2, z: z0 + D * (j + 0.5) / 2 });
          continue;
        }
        const a = x0 + i * W / 2 + (i ? g : 0), c = x0 + (i + 1) * W / 2 - (i ? 0 : g);
        const b = z0 + j * D / 2 + (j ? g : 0), d = z0 + (j + 1) * D / 2 - (j ? 0 : g);
        const st = styles[Math.floor(rng() * styles.length)];
        this.addBuilding(B, st, a, b, c, d, hmin + rng() * (hmax - hmin));
      }
    } else if (district === 'Oak Hollow') {
      const styles = ['pastelPink', 'pastelBlue', 'pastelGreen', 'cream', 'stucco'];
      const roofs = ['roofRed', 'roofGray', 'roofBrown'];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        if (i === 1 && j === 1) { this.trees.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, s: 1.4 }); continue; }
        const cw = W / 3, cd = D / 3;
        const cx = x0 + cw * (i + 0.5), cz = z0 + cd * (j + 0.5);
        const hw = 4.5 + rng() * 1.5, hd = 4 + rng() * 1.5;
        const h = 4 + rng() * 3;
        const st = styles[Math.floor(rng() * styles.length)];
        B.box(st, null, cx - hw, 0, cz - hd, cx + hw, h, cz + hd, 10.5, 7);
        B.pyramid(roofs[Math.floor(rng() * roofs.length)], cx - hw - 0.4, h, cz - hd - 0.4, cx + hw + 0.4, cz + hd + 0.4, 2.5);
        this.addCollider(cx - hw, cx + hw, cz - hd, cz + hd, h + 2);
        if (rng() < 0.7) this.trees.push({ x: cx + (rng() < 0.5 ? -1 : 1) * (hw + 2.5), z: cz + (rng() - 0.5) * 4, s: 0.8 + rng() * 0.5 });
      }
    } else if (district === 'Ironworks') {
      const a = x0 + 2, c = x1 - 2;
      this.addBuilding(B, 'warehouse', a, z0 + 2, c, z0 + D * 0.55, 10 + rng() * 5, 'roofGray');
      // shipping containers
      const cmats = ['container1', 'container2', 'container3', 'container4'];
      for (let k = 0; k < 6; k++) {
        const cx = x0 + 5 + rng() * (W - 18), cz = z0 + D * 0.62 + rng() * (D * 0.3);
        const stack = 1 + Math.floor(rng() * 2);
        if (rng() < 0.5) {
          B.box(cmats[k % 4], cmats[k % 4], cx, 0, cz, cx + 12, 2.6 * stack, cz + 2.5, 3, 3);
          this.addCollider(cx, cx + 12, cz, cz + 2.5, 2.6 * stack);
        } else {
          B.box(cmats[k % 4], cmats[k % 4], cx, 0, cz, cx + 2.5, 2.6 * stack, cz + 12, 3, 3);
          this.addCollider(cx, cx + 2.5, cz, cz + 12, 2.6 * stack);
        }
      }
      this.pickupSpots.push({ x: x1 - 6, z: z1 - 6 });
    }
  }

  addSign(text, x, y, z, rotY, w = 12, h = 3, bg = '#1b3a8a', fg = '#fff') {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: TX.signTexture(text, bg, fg), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.rotation.y = rotY;
    this.group.add(m);
    return m;
  }

  buildSpecial(B, sp, block, x0, x1, z0, z1) {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const roadSide = { x: cx, z: block.z1 + 0 }; // south road edge
    switch (sp) {
      case 'tower': {
        // Solace Tower – the tallest landmark in town
        this.addBuilding(B, 'glassDark', cx - 14, cz - 14, cx + 14, cz + 14, 120, 'roof', false);
        B.box('glassDark', 'roof', cx - 10, 120, cz - 10, cx + 10, 175, cz + 10, 17.5, 21);
        B.box('glassGold', 'roof', cx - 6, 175, cz - 6, cx + 6, 200, cz + 6, 14, 21);
        B.box('metal', 'metal', cx - 0.5, 200, cz - 0.5, cx + 0.5, 235, cz + 0.5, 4, 4);
        this.special.tower = { x: cx, z: cz };
        this.relicSpots.push({ x: cx + 18, z: cz + 18, y: 1.2 });
        break;
      }
      case 'bank': {
        this.addBuilding(B, 'office', cx - 22, cz - 20, cx + 22, cz + 8, 26);
        // columns
        for (let i = 0; i < 6; i++) {
          const px = cx - 18 + i * 7.2;
          B.box('cream', null, px - 0.8, 0, cz + 9, px + 0.8, 12, cz + 10.6, 3, 3);
          this.addCollider(px - 0.8, px + 0.8, cz + 9, cz + 10.6, 12);
        }
        B.box('cream', 'roof', cx - 20, 12, cz + 8, cx + 20, 14, cz + 12, 6, 6);
        this.addSign('BANK OF SOLACE', cx, 16, cz + 8.1, 0, 22, 3.5, '#0e3b2c', '#f3d27a');
        this.special.bank = { x: cx, z: cz + 14, door: { x: cx, z: cz + 12.5 } };
        break;
      }
      case 'police': {
        this.addBuilding(B, 'concrete', cx - 20, z0 + 4, cx + 20, cz + 2, 16);
        B.box('glassBlue', null, cx - 20.05, 7, cz + 1.95, cx + 20.05, 8.2, cz + 2.05, 14, 14);
        this.addSign('POLICE', cx, 12.5, cz + 2.1, 0, 14, 3, '#173a8a', '#fff');
        this.special.police = { x: cx, z: cz + 10, heading: 0 };
        this.parkingSpots.push({ x: cx - 12, z: cz + 16, police: true }, { x: cx + 12, z: cz + 16, police: true });
        break;
      }
      case 'hospital': {
        this.addBuilding(B, 'office', cx - 22, z0 + 4, cx + 22, cz + 4, 30);
        this.addBuilding(B, 'office', cx - 8, cz + 4, cx + 8, cz + 10, 6);
        this.addSign('HOSPITAL', cx, 9, cz + 10.1, 0, 14, 3, '#b71c1c', '#fff');
        this.special.hospital = { x: cx, z: cz + 16, heading: 0 };
        break;
      }
      case 'spray': {
        // garage with open front
        const gx0 = cx - 8, gx1 = cx + 8, gz0 = cz - 12, gz1 = cz + 6;
        B.box('brick', 'roofGray', gx0, 0, gz0, gx1, 7, gz0 + 1, 14, 14);
        B.box('brick', 'roofGray', gx0, 0, gz0, gx0 + 1, 7, gz1, 14, 14);
        B.box('brick', 'roofGray', gx1 - 1, 0, gz0, gx1, 7, gz1, 14, 14);
        B.box('roofGray', 'roofGray', gx0, 6.6, gz0, gx1, 7.2, gz1, 8, 8);
        this.addCollider(gx0, gx1, gz0, gz0 + 1, 7);
        this.addCollider(gx0, gx0 + 1, gz0, gz1, 7);
        this.addCollider(gx1 - 1, gx1, gz0, gz1, 7);
        this.addSign('SPRAY SHACK', cx, 8.6, gz1 + 0.05, 0, 14, 2.6, '#d84315', '#fff');
        this.special.spray = { x: cx, z: cz - 4 };
        break;
      }
      case 'ammo': {
        this.addBuilding(B, 'brickDark', cx - 14, cz - 16, cx + 14, cz + 6, 9);
        this.addSign('AMMO DEPOT', cx, 7.5, cz + 6.1, 0, 14, 2.6, '#263238', '#ffca28');
        this.special.ammo = { x: cx, z: cz + 10 };
        this.addBuilding(B, 'concrete', x0 + 1, z0 + 1, x0 + 12, z0 + 14, 14);
        break;
      }
      case 'safehouse': {
        B.box('cream', null, cx - 9, 0, cz - 12, cx + 9, 7, cz + 2, 10.5, 7);
        B.pyramid('roofGray', cx - 9.5, 7, cz - 12.5, cx + 9.5, cz + 2.5, 3.5);
        this.addCollider(cx - 9, cx + 9, cz - 12, cz + 2, 9);
        B.box('wood', 'wood', cx - 3, 0, cz + 2, cx + 3, 0.4, cz + 6, 3, 3);
        this.special.safehouse = { x: cx, z: cz + 9, heading: Math.PI };
        this.trees.push({ x: cx - 14, z: cz + 10, s: 1.3 }, { x: cx + 14, z: cz + 10, s: 1.2 });
        this.parkingSpots.push({ x: cx + 16, z: cz - 2, safe: true });
        break;
      }
      case 'park': {
        const rng = this.rng;
        for (let k = 0; k < 26; k++) {
          const tx = x0 + 4 + rng() * (x1 - x0 - 8), tz = z0 + 4 + rng() * (z1 - z0 - 8);
          if (Math.abs(tx - cx) < 7 || Math.abs(tz - cz) < 7) continue; // keep paths clear
          this.trees.push({ x: tx, z: tz, s: 0.9 + rng() * 0.8, col: true });
        }
        B.flat('flatSidewalk', cx - 3, z0, cx + 3, z1, 0.12, 3);
        B.flat('flatSidewalk', x0, cz - 3, x1, cz + 3, 0.12, 3);
        // fountain
        B.box('curb', 'flatSidewalk', cx - 5, 0, cz - 5, cx + 5, 0.8, cz + 5, 3, 3);
        B.box('metal', 'metal', cx - 0.6, 0.8, cz - 0.6, cx + 0.6, 3, cz + 0.6, 2, 2);
        this.addCollider(cx - 5, cx + 5, cz - 5, cz + 5, 0.8);
        this.pickupSpots.push({ x: cx + 12, z: cz + 12 });
        this.relicSpots.push({ x: cx - 15, z: cz - 15, y: 1.2 });
        break;
      }
      case 'plaza': {
        const rng = this.rng;
        this.addBuilding(B, 'glassTeal', x0 + 2, z0 + 2, x0 + 24, z0 + 26, 70);
        this.addBuilding(B, 'glassBlue', x1 - 24, z0 + 2, x1 - 2, z0 + 22, 50);
        for (let k = 0; k < 6; k++) this.trees.push({ x: x0 + 8 + k * 9, z: z1 - 8, s: 0.9 + rng() * 0.3, col: true });
        this.pickupSpots.push({ x: cx, z: cz + 10 });
        break;
      }
    }
    void roadSide;
  }

  buildOutskirts(B) {
    const rng = this.rng;
    // Trees scattered on the grass outside the city grid (not on the beach side)
    for (let k = 0; k < 420; k++) {
      const x = -BOUND + 10 + rng() * (BOUND + HALF + 10), z = -BOUND + 10 + rng() * (2 * BOUND - 20);
      if (Math.abs(x) < HALF + 14 && Math.abs(z) < HALF + 14) continue;
      if (x > HALF) continue;
      this.trees.push({ x, z, s: 1 + rng() * 0.9, col: true });
    }
    // A few barns/farm sheds out west
    const sheds = [[-460, -200], [-470, 150], [-430, 420], [150, -470], [-180, 470]];
    for (const [sx, sz] of sheds) this.addBuilding(B, 'brick', sx - 8, sz - 6, sx + 8, sz + 6, 7, 'roofRed');
    this.pickupSpots.push({ x: -460, z: -180 }, { x: 150, z: -450 }, { x: -440, z: 300 });
    this.relicSpots.push({ x: -500, z: -500, y: 1.2 }, { x: -500, z: 500, y: 1.2 }, { x: 0, z: -500, y: 1.2 },
      { x: 300, z: 500, y: 1.2 }, { x: -300, z: -300 + 0, y: 1.2 });
  }

  buildGroundAndWater(grassTex, sandTex) {
    const g = new THREE.PlaneGeometry(4000, 4000);
    g.rotateX(-Math.PI / 2);
    const gt = grassTex.clone(); gt.needsUpdate = true; gt.repeat.set(300, 300);
    const ground = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: gt }));
    ground.position.set(-1600, -0.05, 0);
    ground.receiveShadow = true;
    this.group.add(ground);
    // ground far east under water/sea floor
    // beach sand: flat part + slope
    const sandFlat = new THREE.PlaneGeometry(SHORE - HALF + 4, 2 * BOUND + 40);
    sandFlat.rotateX(-Math.PI / 2);
    const st = sandTex.clone(); st.needsUpdate = true; st.repeat.set(10, 120);
    const sand = new THREE.Mesh(sandFlat, new THREE.MeshLambertMaterial({ map: st }));
    sand.position.set((HALF + SHORE) / 2 - 2, 0.0, 0);
    sand.receiveShadow = true;
    this.group.add(sand);
    const slopeLen = 7 / 0.12;
    const slope = new THREE.PlaneGeometry(slopeLen, 2 * BOUND + 40, 1, 1);
    slope.rotateX(-Math.PI / 2);
    const sl = new THREE.Mesh(slope, sand.material);
    sl.rotation.z = -Math.atan(0.12);
    sl.position.set(SHORE + slopeLen / 2, -3.5, 0);
    this.group.add(sl);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x8c7a55 }));
    floor.position.set(SHORE + slopeLen + 1500, -7, 0);
    this.group.add(floor);
    // water
    const wt = TX.waterTexture(); wt.repeat.set(200, 200);
    this.waterTex = wt;
    const water = new THREE.Mesh(new THREE.PlaneGeometry(3000, 4000).rotateX(-Math.PI / 2),
      new THREE.MeshPhongMaterial({ map: wt, color: 0x5fb0d0, transparent: true, opacity: 0.85, shininess: 90, specular: 0x88aacc }));
    water.position.set(SHORE + 1500, WATER_Y, 0);
    this.group.add(water);
    this.water = water;
  }

  buildPier() {
    const p = { x0: 446, x1: 560, z0: -9, z1: 9, h: 1.4 };
    this.pier = p;
    const B = new Builder();
    B.box('wood', 'wood', p.x0, -6, p.z0, p.x1, p.h, p.z1, 4, 4);
    // entry ramp visual
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(14.2, 0.3, p.z1 - p.z0), this.mats.wood);
    ramp.position.set(p.x0 - 7, p.h / 2 - 0.1, 0);
    ramp.rotation.z = Math.atan2(p.h, 14);
    ramp.receiveShadow = true;
    this.group.add(ramp);
    // railings
    B.box('wood', 'wood', p.x0, p.h, p.z0, p.x1, p.h + 1.1, p.z0 + 0.3, 4, 4);
    B.box('wood', 'wood', p.x0, p.h, p.z1 - 0.3, p.x1, p.h + 1.1, p.z1, 4, 4);
    B.box('wood', 'wood', p.x1 - 0.3, p.h, p.z0, p.x1, p.h + 1.1, p.z1, 4, 4);
    this.addCollider(p.x0, p.x1, p.z0 - 0.5, p.z0 + 0.3, p.h + 1.1);
    this.addCollider(p.x0, p.x1, p.z1 - 0.3, p.z1 + 0.5, p.h + 1.1);
    this.addCollider(p.x1 - 0.3, p.x1 + 0.5, p.z0, p.z1, p.h + 1.1);
    // side deck for ferris wheel
    B.box('wood', 'wood', 500, -6, p.z1, 540, p.h, p.z1 + 26, 4, 4);
    this.addCollider(500, 540, p.z1 + 0.3, p.z1 + 26, p.h + 1.0);
    B.build(this.mats, this.group);
    // Ferris wheel
    const wheel = new THREE.Group();
    const rimMat = new THREE.MeshLambertMaterial({ color: 0xe8e8e8, emissive: 0xff5577, emissiveIntensity: 0 });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(18, 0.5, 6, 48), rimMat);
    wheel.add(rim);
    const rim2 = rim.clone(); rim2.position.z = 2; wheel.add(rim2);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.3, 36, 0.3), rimMat);
      spoke.rotation.z = a; spoke.position.z = 1;
      wheel.add(spoke);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 2.2),
        new THREE.MeshLambertMaterial({ color: [0xe53935, 0xfdd835, 0x1e88e5, 0x43a047][i % 4] }));
      cab.position.set(Math.cos(a) * 18, Math.sin(a) * 18, 1);
      cab.userData.a = a;
      wheel.add(cab);
    }
    wheel.position.set(520, p.h + 20.5, p.z1 + 13);
    this.group.add(wheel);
    const legMat = new THREE.MeshLambertMaterial({ color: 0xcfcfcf });
    for (const s of [-1, 1]) for (const zz of [-1.5, 3.5]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.8, 23, 0.8), legMat);
      leg.position.set(520 + s * 6, p.h + 10, p.z1 + 13 + zz - 1);
      leg.rotation.z = s * 0.27;
      this.group.add(leg);
    }
    this.addCollider(512, 528, p.z1 + 10, p.z1 + 17, 30);
    this.ferris = wheel;
    this.ferrisMat = rimMat;
    this.relicSpots.push({ x: 555, z: 0, y: p.h + 1.2 });
    this.pickupSpots.push({ x: 470, z: 0, y: p.h });
  }

  buildTrees() {
    const trunkGeo = new THREE.CylinderGeometry(0.25, 0.35, 3, 6).translate(0, 1.5, 0);
    const leafGeo = new THREE.IcosahedronGeometry(2.2, 0).translate(0, 4.4, 0);
    const n = this.trees.length;
    const trunk = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: 0x5b4030 }), n);
    const leaves = new THREE.InstancedMesh(leafGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const col = new THREE.Color();
    this.trees.forEach((t, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.rng() * 6);
      s.setScalar(t.s); p.set(t.x, 0, t.z);
      m.compose(p, q, s);
      trunk.setMatrixAt(i, m);
      s.set(t.s * (0.9 + this.rng() * 0.3), t.s * (0.8 + this.rng() * 0.4), t.s * (0.9 + this.rng() * 0.3));
      m.compose(p, q, s);
      leaves.setMatrixAt(i, m);
      col.setHSL(0.22 + this.rng() * 0.1, 0.45 + this.rng() * 0.2, 0.25 + this.rng() * 0.12);
      leaves.setColorAt(i, col);
      if (t.col) this.addCollider(t.x - 0.4 * t.s, t.x + 0.4 * t.s, t.z - 0.4 * t.s, t.z + 0.4 * t.s, 4, 'tree');
    });
    trunk.castShadow = leaves.castShadow = true;
    leaves.receiveShadow = true;
    this.group.add(trunk, leaves);

    // palm trees along the beach
    const palms = [];
    for (let z = -BOUND + 20; z < BOUND - 20; z += 22) {
      if (Math.abs(z) < 16) continue;
      palms.push({ x: HALF + 14 + this.rng() * 6, z: z + this.rng() * 6 });
      if (this.rng() < 0.6) palms.push({ x: 400 + this.rng() * 30, z: z + this.rng() * 10 });
    }
    const pt = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.2, 0.32, 9, 6).translate(0, 4.5, 0),
      new THREE.MeshLambertMaterial({ color: 0x8a6b4a }), palms.length);
    const leafG = new THREE.ConeGeometry(3.4, 1.6, 7).translate(0, 9.2, 0);
    const pl = new THREE.InstancedMesh(leafG, new THREE.MeshLambertMaterial({ color: 0x3f8a3a }), palms.length);
    palms.forEach((t, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), (this.rng() - 0.5) * 0.15);
      s.setScalar(0.9 + this.rng() * 0.3); p.set(t.x, 0, t.z);
      m.compose(p, q, s);
      pt.setMatrixAt(i, m); pl.setMatrixAt(i, m);
      this.addCollider(t.x - 0.35, t.x + 0.35, t.z - 0.35, t.z + 0.35, 9, 'tree');
    });
    pt.castShadow = pl.castShadow = true;
    this.group.add(pt, pl);
  }

  buildStreetFurniture() {
    // Street lamps at block corners + traffic lights at intersections
    const lampPos = [];
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const b = this.blocks[i * N + j];
      lampPos.push([b.x0 + 0.8, b.z0 + 0.8], [b.x1 - 0.8, b.z1 - 0.8]);
      lampPos.push([(b.x0 + b.x1) / 2, b.z0 + 0.8], [(b.x0 + b.x1) / 2, b.z1 - 0.8]);
    }
    const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.1, 0.14, 7, 5).translate(0, 3.5, 0),
      new THREE.MeshLambertMaterial({ color: 0x3a3d42 }), lampPos.length);
    this.lampMat = new THREE.MeshLambertMaterial({ color: 0xfff3c4, emissive: 0xffd27a, emissiveIntensity: 0 });
    const head = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.25, 0.7).translate(0, 7, 0), this.lampMat, lampPos.length);
    const m = new THREE.Matrix4();
    lampPos.forEach(([x, z], i) => {
      m.makeTranslation(x, 0, z);
      pole.setMatrixAt(i, m); head.setMatrixAt(i, m);
    });
    pole.castShadow = true;
    this.group.add(pole, head);

    // traffic lights: one head facing each axis per intersection
    const heads = [];
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
      const x = roadC(i), z = roadC(j);
      heads.push({ x: x + R / 2 + 0.6, z: z - R / 2 - 0.6, axis: 'x' });
      heads.push({ x: x - R / 2 - 0.6, z: z + R / 2 + 0.6, axis: 'x' });
      heads.push({ x: x - R / 2 - 0.6, z: z - R / 2 - 0.6, axis: 'z' });
      heads.push({ x: x + R / 2 + 0.6, z: z + R / 2 + 0.6, axis: 'z' });
    }
    const tpole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.09, 4.5, 5).translate(0, 2.25, 0),
      new THREE.MeshLambertMaterial({ color: 0x2b2d30 }), heads.length);
    const lightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const tl = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 1.3, 0.5).translate(0, 4.9, 0), lightMat, heads.length);
    heads.forEach((h, k) => {
      m.makeTranslation(h.x, 0, h.z);
      tpole.setMatrixAt(k, m); tl.setMatrixAt(k, m);
      tl.setColorAt(k, new THREE.Color(0x00ff00));
    });
    this.group.add(tpole, tl);
    this.tlHeads = heads; this.tlMesh = tl; this._tlLast = '';
  }

  buildRamps() {
    const defs = [
      { x: 400, z: -160, axis: 'z', sign: 1 }, { x: 405, z: 220, axis: 'z', sign: -1 },
      { x: -440, z: 60, axis: 'z', sign: -1 }, { x: 60, z: 450, axis: 'x', sign: 1 },
      { x: -120, z: -450, axis: 'x', sign: -1 }, { x: -470, z: -380, axis: 'z', sign: 1 },
    ];
    const mat = new THREE.MeshLambertMaterial({ color: 0xd2a23a, map: TX.tileTexture('#c8962e', 'rgba(0,0,0,0.4)', 64, 4, 500) });
    defs.forEach((d, idx) => {
      const r = { ...d, len: 14, w: 6, h: 3.6, id: idx };
      this.ramps.push(r);
      // wedge geometry along +z, then rotate
      const L = r.len, W = r.w, H = r.h;
      const shape = new THREE.Shape();
      shape.moveTo(-L / 2, 0); shape.lineTo(L / 2, 0); shape.lineTo(L / 2, H); shape.lineTo(-L / 2, 0);
      const geo = new THREE.ExtrudeGeometry(shape, { depth: W, bevelEnabled: false });
      geo.translate(0, 0, -W / 2);
      // shape x is "along"; rotate so along aligns with axis*sign
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = mesh.receiveShadow = true;
      let rot = 0;
      if (r.axis === 'x') rot = r.sign > 0 ? 0 : Math.PI;
      else rot = r.sign > 0 ? -Math.PI / 2 : Math.PI / 2;
      mesh.rotation.y = rot;
      mesh.position.set(r.x, 0, r.z);
      this.group.add(mesh);
    });
  }

  buildMountains() {
    const mat = new THREE.MeshLambertMaterial({ color: 0x5d6b47, flatShading: true });
    const mat2 = new THREE.MeshLambertMaterial({ color: 0x7a6e58, flatShading: true });
    const rng = this.rng;
    for (let k = 0; k < 40; k++) {
      const a = (k / 40) * Math.PI * 2;
      if (Math.cos(a) > 0.55) continue; // no mountains over the ocean
      const r = 760 + rng() * 260;
      const h = 90 + rng() * 200;
      const m = new THREE.Mesh(new THREE.ConeGeometry(150 + rng() * 140, h, 7, 1), rng() < 0.5 ? mat : mat2);
      m.position.set(Math.cos(a) * r, h / 2 - 5, Math.sin(a) * r);
      m.rotation.y = rng() * 6;
      this.group.add(m);
    }
  }

  update(dt, night) {
    this.lightPhaseTime += dt;
    for (const m of this.buildingMats) m.emissiveIntensity = night * 0.95;
    this.lampMat.emissiveIntensity = night * 1.6;
    this.ferrisMat.emissiveIntensity = night * 0.9;
    this.ferris.rotation.z += dt * 0.08;
    for (const c of this.ferris.children) if (c.userData.a !== undefined) c.rotation.z = -this.ferris.rotation.z;
    this.waterTex.offset.x += dt * 0.004; this.waterTex.offset.y += dt * 0.002;
    // traffic light colours
    const sx = this.lightState('x'), sz = this.lightState('z');
    const key = sx + sz;
    if (key !== this._tlLast) {
      this._tlLast = key;
      const cols = { green: new THREE.Color(0x22ff44), yellow: new THREE.Color(0xffcc00), red: new THREE.Color(0xff2222) };
      this.tlHeads.forEach((h, k) => this.tlMesh.setColorAt(k, cols[h.axis === 'x' ? sx : sz]));
      this.tlMesh.instanceColor.needsUpdate = true;
    }
  }
}
